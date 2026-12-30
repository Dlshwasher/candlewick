# Minimal static file server for Candlewick (no Python/Node needed).
# Also forwards /yf/* to Yahoo Finance so the browser can load stock data (Yahoo blocks direct browser calls via CORS),
# and handles the optional Schwab connection (/schwab/*) for live futures prices.
# Usage:  powershell -ExecutionPolicy Bypass -File serve.ps1 [-Port 8080]
#         powershell -ExecutionPolicy Bypass -File serve.ps1 -SetupSchwab     (one-time: store your Schwab App Key/Secret)
#         powershell -ExecutionPolicy Bypass -File serve.ps1 -ShareSchwab     (share the Schwab sign-in with your other
#                                                                              computers through the OneDrive folder)
param([int]$Port = 8080, [switch]$SetupSchwab, [switch]$ShareSchwab, [string]$DataDir = '')

# Your saved settings (drawings, watchlist, indicators, theme...) live in this folder. It's inside the OneDrive
# project folder by default, so every computer running Candlewick from OneDrive shares them.
$userDir = if ($DataDir) { $DataDir } else { Join-Path $PSScriptRoot 'userdata' }
$userFile = Join-Path $userDir 'candlewick-settings.json'

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
# Requests are served in parallel (see the RunspacePool at the bottom); the default of 2 connections per host
# would make parallel Yahoo calls queue up.
[Net.ServicePointManager]::DefaultConnectionLimit = 16
Add-Type -AssemblyName System.Security

# State shared by all request threads. Hashtable is synchronized; the lock objects serialize the Yahoo crumb
# refresh, Schwab state file reads/writes (and token refresh), and the settings file read/write.
$shared = [hashtable]::Synchronized(@{
  YfJar = New-Object Net.CookieContainer; YfCrumb = $null; YfLock = New-Object Object
  SchwabLock = New-Object Object; UserLock = New-Object Object
  AlertLock = New-Object Object; AlertCheck = $null; AlertError = $null   # phone alerts: file lock, last check, last problem
  Ust = [hashtable]::Synchronized(@{})
  Earn = [hashtable]::Synchronized(@{})   # earnings per symbol, kept 6 hours
  OptStats = [hashtable]::Synchronized(@{})   # options volume totals per symbol, kept 60 s
})

# ---------------------------------------------------------------------------------------------
# Schwab: pricing only.
# - App key/secret and tokens are stored encrypted with Windows DPAPI (readable only by this Windows user).
# - The long-lived refresh token never leaves this process. The browser only receives the 30-minute
#   access token that the price stream login requires.
# - Only two Schwab API calls exist in this file: streamer info (userPreference) and quotes. There is no
#   code for orders, balances or positions, and no generic pass-through.
# - /schwab/* only answers requests addressed to localhost that carry the X-Candlewick header, so other
#   websites can't call it (cross-site requests can't add that header without a CORS preflight we never allow).
# ---------------------------------------------------------------------------------------------
$schwabApi = 'https://api.schwabapi.com'
$schwabDir = Join-Path $env:LOCALAPPDATA 'Candlewick'
$schwabFile = Join-Path $schwabDir 'schwab.dat'
$refreshLifetime = 7 * 86400
# Shared sign-in (serve.ps1 -ShareSchwab): Schwab allows one active sign-in per app, so signing in on a second
# computer cancels the first. Shared mode keeps the App Key, Secret and sign-in in the OneDrive project folder
# (userdata\schwab-shared.dat, never in the backup), encrypted with a passphrase (PBKDF2-SHA256 200,000 rounds ->
# AES-256-CBC + HMAC-SHA256). Each computer keeps the passphrase in its own DPAPI-protected file, so it's typed once
# per computer; then every computer running Candlewick from OneDrive uses, and renews, the same sign-in.
$sharedSchwabFile = Join-Path $userDir 'schwab-shared.dat'
$passFile = Join-Path $schwabDir 'schwab-pass.dat'
# Phone alerts (see Watch-Alerts): this computer's settings, kept out of OneDrive and the share zip.
$alertsFile = Join-Path $schwabDir 'alerts.json'
$ntfyBase = 'https://ntfy.sh'

function Get-SchwabPass {
  if (-not (Test-Path $passFile)) { return $null }
  try { return [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($passFile), $null, 'CurrentUser')) } catch { return $null }
}
function Get-SchwabKeys($pass, [byte[]]$salt) {
  # The slow passphrase-to-key step runs once per salt (the file keeps its salt when re-saved), then is cached.
  $id = [Convert]::ToBase64String($salt) + '|' + $pass.GetHashCode()
  if (-not $shared.SchwabKeys) { $shared.SchwabKeys = [hashtable]::Synchronized(@{}) }
  if (-not $shared.SchwabKeys[$id]) {
    $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes($pass, $salt, 200000, [Security.Cryptography.HashAlgorithmName]::SHA256)
    $shared.SchwabKeys[$id] = $kdf.GetBytes(64)   # 32 bytes AES key + 32 bytes HMAC key
  }
  return $shared.SchwabKeys[$id]
}
function Protect-SchwabShared([byte[]]$plain, $pass, [byte[]]$salt) {
  if (-not $salt) { $salt = New-Object byte[] 16; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($salt) }
  $k = Get-SchwabKeys $pass $salt
  $aes = [Security.Cryptography.Aes]::Create(); $aes.Key = [byte[]]$k[0..31]; $aes.GenerateIV()
  $ct = $aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length)
  $body = [byte[]]([Text.Encoding]::ASCII.GetBytes('CWS1') + $salt + $aes.IV + $ct)
  $mac = (New-Object Security.Cryptography.HMACSHA256 (, [byte[]]$k[32..63])).ComputeHash($body)
  return [byte[]]($body + $mac)
}
function Unprotect-SchwabShared([byte[]]$data, $pass) {
  if ($data.Length -lt 4 + 16 + 16 + 16 + 32 -or [Text.Encoding]::ASCII.GetString($data, 0, 4) -ne 'CWS1') { throw 'not a Candlewick shared sign-in file' }
  $salt = [byte[]]$data[4..19]; $iv = [byte[]]$data[20..35]
  $k = Get-SchwabKeys $pass $salt
  $body = [byte[]]$data[0..($data.Length - 33)]; $mac = [byte[]]$data[($data.Length - 32)..($data.Length - 1)]
  $want = (New-Object Security.Cryptography.HMACSHA256 (, [byte[]]$k[32..63])).ComputeHash($body)
  $diff = 0; for ($i = 0; $i -lt 32; $i++) { $diff = $diff -bor ($want[$i] -bxor $mac[$i]) }
  if ($diff -ne 0) { throw 'wrong passphrase (or the file was changed)' }
  $aes = [Security.Cryptography.Aes]::Create(); $aes.Key = [byte[]]$k[0..31]; $aes.IV = $iv
  $ct = [byte[]]$data[36..($data.Length - 33)]
  return @{ Plain = $aes.CreateDecryptor().TransformFinalBlock($ct, 0, $ct.Length); Salt = $salt }
}
function ConvertTo-SchwabHash([byte[]]$plain) {
  $obj = [Text.Encoding]::UTF8.GetString($plain) | ConvertFrom-Json
  $h = @{}
  $obj.PSObject.Properties | ForEach-Object { $h[$_.Name] = $_.Value }
  return $h
}

function Read-SchwabState {
  [Threading.Monitor]::Enter($shared.SchwabLock)   # reentrant; never read while another request writes
  try {
    $pass = Get-SchwabPass
    if ($pass) { # shared mode: the OneDrive copy
      if (-not (Test-Path $sharedSchwabFile)) { return $null }
      try { return ConvertTo-SchwabHash (Unprotect-SchwabShared ([IO.File]::ReadAllBytes($sharedSchwabFile)) $pass).Plain } catch { return $null }
    }
    if (-not (Test-Path $schwabFile)) { return $null }
    try {
      return ConvertTo-SchwabHash ([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($schwabFile), $null, 'CurrentUser'))
    } catch { return $null }
  } finally { [Threading.Monitor]::Exit($shared.SchwabLock) }
}

function Save-SchwabState($s) {
  [Threading.Monitor]::Enter($shared.SchwabLock)
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($s | ConvertTo-Json -Compress))
    $pass = Get-SchwabPass
    if ($pass) { # shared mode: write the OneDrive copy in one step (keeping its salt so the key needn't be re-derived)
      $salt = $null
      if (Test-Path $sharedSchwabFile) { try { $salt = (Unprotect-SchwabShared ([IO.File]::ReadAllBytes($sharedSchwabFile)) $pass).Salt } catch { } }
      New-Item -ItemType Directory -Force $userDir | Out-Null
      $tmp = "$sharedSchwabFile.tmp"
      [IO.File]::WriteAllBytes($tmp, (Protect-SchwabShared $bytes $pass $salt))
      Move-Item -Force $tmp $sharedSchwabFile
      return
    }
    New-Item -ItemType Directory -Force $schwabDir | Out-Null
    [IO.File]::WriteAllBytes($schwabFile, [Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'CurrentUser'))
  } finally { [Threading.Monitor]::Exit($shared.SchwabLock) }
}

function Read-Secret($prompt) {
  $sec = Read-Host $prompt -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

if ($ShareSchwab) {
  Write-Host ''
  Write-Host 'Candlewick - share the Schwab sign-in between your computers (pricing only)' -ForegroundColor Cyan
  Write-Host "Shared file (encrypted with your passphrase): $sharedSchwabFile"
  Write-Host ''
  New-Item -ItemType Directory -Force $schwabDir | Out-Null
  if (Test-Path $sharedSchwabFile) {
    # Another computer already shares it: just unlock it here.
    $pass = Read-Secret 'Passphrase you chose on the other computer (hidden)'
    try { $null = Unprotect-SchwabShared ([IO.File]::ReadAllBytes($sharedSchwabFile)) $pass }
    catch { Write-Host "That passphrase doesn't open it ($($_.Exception.Message)). Nothing changed." -ForegroundColor Red; exit 1 }
    [IO.File]::WriteAllBytes($passFile, [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($pass), $null, 'CurrentUser'))
    Write-Host 'Done. This computer now uses the shared Schwab sign-in. Restart Candlewick here.' -ForegroundColor Green
    exit 0
  }
  $s = Read-SchwabState
  if (-not $s -or -not $s.appKey) { Write-Host 'Schwab isn''t set up on this computer yet. Run serve.ps1 -SetupSchwab first (or run -ShareSchwab on the computer where it is set up).' -ForegroundColor Red; exit 1 }
  Write-Host 'Choose a passphrase (at least 8 characters). You''ll type it once on each of your other computers.'
  $p1 = Read-Secret 'New passphrase (hidden)'
  if ($p1.Length -lt 8) { Write-Host 'Too short. Nothing changed.' -ForegroundColor Red; exit 1 }
  $p2 = Read-Secret 'Same passphrase again (hidden)'
  if ($p1 -cne $p2) { Write-Host 'The two didn''t match. Nothing changed.' -ForegroundColor Red; exit 1 }
  [IO.File]::WriteAllBytes($passFile, [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($p1), $null, 'CurrentUser'))
  Save-SchwabState $s   # now goes to the shared file
  Write-Host 'Done. The Schwab sign-in is now shared through OneDrive. Restart Candlewick here, then on each other computer run:' -ForegroundColor Green
  Write-Host '  powershell -ExecutionPolicy Bypass -File serve.ps1 -ShareSchwab'
  exit 0
}

function Get-Now { [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }

if ($SetupSchwab) {
  Write-Host ''
  Write-Host 'Candlewick - Schwab setup (pricing only)' -ForegroundColor Cyan
  Write-Host 'Paste the App Key and Secret from your app at developer.schwab.com.'
  Write-Host "They are saved encrypted for Windows user '$env:USERNAME' at $schwabFile"
  Write-Host ''
  $key = (Read-Host 'App Key').Trim()
  $sec = Read-Host 'Secret (hidden)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { $secPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  $cb = (Read-Host 'Callback URL exactly as registered [https://127.0.0.1]').Trim()
  if (-not $cb) { $cb = 'https://127.0.0.1' }
  if (-not $key -or -not $secPlain) { Write-Host 'App Key and Secret are both required. Nothing saved.' -ForegroundColor Red; exit 1 }
  Save-SchwabState @{ appKey = $key; appSecret = $secPlain; callback = $cb }
  Write-Host 'Saved. Start Candlewick and click "Schwab" in the status bar to sign in.' -ForegroundColor Green
  exit 0
}

function Invoke-Http($method, $url, $headers, $body, $contentType) {
  $req = [Net.HttpWebRequest]::Create($url)
  $req.Method = $method
  $req.Timeout = 15000
  $req.Accept = 'application/json'
  $req.UserAgent = 'Candlewick'
  if ($headers) { foreach ($k in $headers.Keys) { $req.Headers[$k] = $headers[$k] } }
  if ($body) {
    $req.ContentType = $contentType
    $b = [Text.Encoding]::UTF8.GetBytes($body)
    $req.ContentLength = $b.Length
    $st = $req.GetRequestStream(); $st.Write($b, 0, $b.Length); $st.Close()
  }
  try { $resp = $req.GetResponse() }
  catch [Net.WebException] { $resp = $_.Exception.Response; if (-not $resp) { throw } }
  $sr = New-Object IO.StreamReader($resp.GetResponseStream())
  $text = $sr.ReadToEnd()
  $code = [int]$resp.StatusCode
  $resp.Close()
  return @{ Status = $code; Text = $text }
}

function Get-BasicAuth($s) { 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$($s.appKey):$($s.appSecret)")) }

function Save-Tokens($s, $tok) {
  $s.accessToken = $tok.access_token
  $s.accessExpires = (Get-Now) + [int]$tok.expires_in
  if ($tok.refresh_token) { $s.refreshToken = $tok.refresh_token }
  Save-SchwabState $s
}

function Get-SchwabSession {
  # Returns state with a valid access token, refreshing it (server-side) when it is close to expiry.
  # Held under the Schwab lock so parallel requests refresh the token only once and never write the file together.
  [Threading.Monitor]::Enter($shared.SchwabLock)
  try {
    $s = Read-SchwabState
    if (-not $s -or -not $s.refreshToken -or ((Get-Now) -gt ([long]$s.refreshIssued + $refreshLifetime))) { throw 'NOT_CONNECTED' }
    if ($s.accessToken -and ([long]$s.accessExpires -gt (Get-Now) + 120)) { return $s }
    $body = 'grant_type=refresh_token&refresh_token=' + [Uri]::EscapeDataString($s.refreshToken)
    $r = Invoke-Http 'POST' "$schwabApi/v1/oauth/token" @{ Authorization = (Get-BasicAuth $s) } $body 'application/x-www-form-urlencoded'
    if ($r.Status -ne 200) { throw 'NOT_CONNECTED' }
    Save-Tokens $s ($r.Text | ConvertFrom-Json)
    return $s
  } finally { [Threading.Monitor]::Exit($shared.SchwabLock) }
}

# Today's options volume for a symbol across every expiry (/schwab/optstats): calls and puts traded, the strike
# traded most, and the busiest call and put contracts, plus the same per expiry. A whole chain for SPY or $SPX is
# too big for Schwab to send at once (502), so each expiry is fetched on its own, 6 at a time (~0.5 MB each), and
# only the numbers needed are picked out of the text. Cached 60 s per symbol.
function Get-OptionStats($sym) {
  $key = $sym.ToUpper()
  $c = $shared.OptStats[$key]
  if ($c -and ((Get-Now) - $c.at) -lt 60) { return $c.json }
  $s = Get-SchwabSession
  $auth = "Bearer $($s.accessToken)"
  $q = [Uri]::EscapeDataString($sym)
  $r = Invoke-Http 'GET' "$schwabApi/marketdata/v1/expirationchain?symbol=$q" @{ Authorization = $auth }
  if ($r.Status -eq 401) { throw 'NOT_CONNECTED' }
  if ($r.Status -ne 200) { throw "expirations: Schwab returned $($r.Status)" }
  $dates = @(($r.Text | ConvertFrom-Json).expirationList | ForEach-Object { $_.expirationDate } | Where-Object { $_ -match '^\d{4}-\d{2}-\d{2}$' })
  # One option = a flat object with one nested list (optionDeliverablesList); putCall comes before totalVolume, then strikePrice.
  $rx = [regex]'"putCall":"(CALL|PUT)",(?:[^{]|\{[^{}]*\})*?"totalVolume":(\d+)(?:[^{]|\{[^{}]*\})*?"strikePrice":([0-9.]+)'
  $calls = 0L; $puts = 0L; $byStrike = @{}; $topCall = $null; $topPut = $null; $exps = New-Object Collections.ArrayList; $failed = 0
  for ($i = 0; $i -lt $dates.Count; $i += 6) {
    $jobs = foreach ($d in $dates[$i..([Math]::Min($i + 5, $dates.Count - 1))]) {
      $w = [Net.HttpWebRequest]::Create("$schwabApi/marketdata/v1/chains?symbol=$q&contractType=ALL&includeUnderlyingQuote=false&strategy=SINGLE&fromDate=$d&toDate=$d")
      $w.Headers['Authorization'] = $auth; $w.Accept = 'application/json'; $w.UserAgent = 'Candlewick'; $w.Timeout = 20000
      $w.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
      @{ d = $d; t = $w.GetResponseAsync() }
    }
    foreach ($j in $jobs) {
      try {
        $resp = $j.t.GetAwaiter().GetResult()
        $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $text = $sr.ReadToEnd(); $resp.Close()
      } catch { $failed++; continue }
      $ec = 0L; $ep = 0L; $es = @{}
      foreach ($m in $rx.Matches($text)) {
        $v = [long]$m.Groups[2].Value; $k = [double]$m.Groups[3].Value; $isCall = $m.Groups[1].Value -eq 'CALL'
        if (-not $es.ContainsKey($k)) { $es[$k] = @(0L, 0L) }
        if (-not $byStrike.ContainsKey($k)) { $byStrike[$k] = @(0L, 0L) }
        if ($isCall) {
          $ec += $v; $es[$k][0] += $v; $byStrike[$k][0] += $v
          if (-not $topCall -or $v -gt $topCall.volume) { $topCall = @{ strike = $k; exp = $j.d; volume = $v } }
        } else {
          $ep += $v; $es[$k][1] += $v; $byStrike[$k][1] += $v
          if (-not $topPut -or $v -gt $topPut.volume) { $topPut = @{ strike = $k; exp = $j.d; volume = $v } }
        }
      }
      $calls += $ec; $puts += $ep
      $best = $null
      foreach ($k in $es.Keys) { if (-not $best -or ($es[$k][0] + $es[$k][1]) -gt ($es[$best][0] + $es[$best][1])) { $best = $k } }
      $null = $exps.Add(@{ date = $j.d; calls = $ec; puts = $ep; top = $(if ($null -ne $best) { @{ strike = $best; calls = $es[$best][0]; puts = $es[$best][1] } } else { $null }) })
    }
  }
  $best = $null
  foreach ($k in $byStrike.Keys) { if ($null -eq $best -or ($byStrike[$k][0] + $byStrike[$k][1]) -gt ($byStrike[$best][0] + $byStrike[$best][1])) { $best = $k } }
  $out = @{
    symbol = $sym; at = (Get-Now); expiries = $dates.Count; failed = $failed; calls = $calls; puts = $puts
    top = $(if ($null -ne $best) { @{ strike = $best; calls = $byStrike[$best][0]; puts = $byStrike[$best][1] } } else { $null })
    topCall = $topCall; topPut = $topPut; exps = @($exps)
  }
  $json = $out | ConvertTo-Json -Compress -Depth 6
  if (-not $failed) { $shared.OptStats[$key] = @{ at = (Get-Now); json = $json } }
  return $json
}

function Send-Json($res, $obj, [int]$status = 200) {
  $res.StatusCode = $status
  Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Compress -Depth 8))) 'application/json; charset=utf-8' $false
}

function Read-Body($req) {
  $sr = New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)
  return $sr.ReadToEnd()
}

function Invoke-SchwabRoute($ctx) {
  $req = $ctx.Request; $res = $ctx.Response
  $hostOk = @("localhost:$Port", "127.0.0.1:$Port") -contains $req.Headers['Host']
  if (-not $hostOk -or $req.Headers['X-Candlewick'] -ne '1') { Send-Json $res @{ error = 'forbidden' } 403; return }
  # connect/disconnect read, change and save the state file: one at a time (also blocks token refreshes meanwhile).
  $locked = $req.HttpMethod -eq 'POST'
  if ($locked) { [Threading.Monitor]::Enter($shared.SchwabLock) }
  try {
    switch ($req.Url.AbsolutePath) {
      '/schwab/status' {
        $s = Read-SchwabState
        $exp = if ($s -and $s.refreshIssued) { [long]$s.refreshIssued + $refreshLifetime } else { 0 }
        Send-Json $res @{ configured = [bool]($s -and $s.appKey); connected = [bool]($s -and $s.refreshToken -and $exp -gt (Get-Now)); signInExpires = $exp; callback = $(if ($s) { $s.callback } else { '' }); shared = [bool](Get-SchwabPass) }
      }
      '/schwab/authorize-url' {
        $s = Read-SchwabState
        if (-not $s -or -not $s.appKey) { Send-Json $res @{ error = 'Run serve.ps1 -SetupSchwab first.' } 400; return }
        $u = "$schwabApi/v1/oauth/authorize?response_type=code&client_id=$([Uri]::EscapeDataString($s.appKey))&redirect_uri=$([Uri]::EscapeDataString($s.callback))"
        Send-Json $res @{ url = $u }
      }
      '/schwab/connect' {
        if ($req.HttpMethod -ne 'POST') { Send-Json $res @{ error = 'POST only' } 405; return }
        $s = Read-SchwabState
        if (-not $s -or -not $s.appKey) { Send-Json $res @{ error = 'Run serve.ps1 -SetupSchwab first.' } 400; return }
        $redirect = ((Read-Body $req) | ConvertFrom-Json).redirectUrl
        $m = [regex]::Match([string]$redirect, '[?&]code=([^&#]+)')
        if (-not $m.Success) { Send-Json $res @{ error = 'That URL has no "code=" in it. Copy the whole address after signing in.' } 400; return }
        $code = [Uri]::UnescapeDataString($m.Groups[1].Value)
        $body = "grant_type=authorization_code&code=$([Uri]::EscapeDataString($code))&redirect_uri=$([Uri]::EscapeDataString($s.callback))"
        $r = Invoke-Http 'POST' "$schwabApi/v1/oauth/token" @{ Authorization = (Get-BasicAuth $s) } $body 'application/x-www-form-urlencoded'
        if ($r.Status -ne 200) {
          $msg = $(try { ($r.Text | ConvertFrom-Json).error_description } catch { $null })
          Send-Json $res @{ error = "Schwab refused the sign-in ($($r.Status)). $msg The code is only valid for about 30 seconds - try again." } 400; return
        }
        $s.refreshIssued = Get-Now
        Save-Tokens $s ($r.Text | ConvertFrom-Json)
        Send-Json $res @{ connected = $true; signInExpires = $s.refreshIssued + $refreshLifetime }
      }
      '/schwab/disconnect' {
        if ($req.HttpMethod -ne 'POST') { Send-Json $res @{ error = 'POST only' } 405; return }
        $s = Read-SchwabState
        if ($s) { foreach ($k in 'accessToken', 'accessExpires', 'refreshToken', 'refreshIssued') { $s.Remove($k) }; Save-SchwabState $s }
        Send-Json $res @{ connected = $false }
      }
      '/schwab/stream' {
        $s = Get-SchwabSession
        $r = Invoke-Http 'GET' "$schwabApi/trader/v1/userPreference" @{ Authorization = "Bearer $($s.accessToken)" }
        if ($r.Status -eq 401) { throw 'NOT_CONNECTED' }
        if ($r.Status -ne 200) { Send-Json $res @{ error = "Schwab returned $($r.Status) for streamer info" } 502; return }
        $si = @(($r.Text | ConvertFrom-Json).streamerInfo)[0]
        Send-Json $res @{
          accessToken = $s.accessToken; expires = $s.accessExpires; socketUrl = $si.streamerSocketUrl
          customerId = $si.schwabClientCustomerId; correlId = $si.schwabClientCorrelId
          channel = $si.schwabClientChannel; functionId = $si.schwabClientFunctionId
        }
      }
      '/schwab/quotes' {
        $syms = [string]$req.QueryString['symbols']
        if ($syms -notmatch '^[A-Za-z0-9/.,^=$\-]{1,2000}$') { Send-Json $res @{ error = 'bad symbols' } 400; return }
        $s = Get-SchwabSession
        $r = Invoke-Http 'GET' "$schwabApi/marketdata/v1/quotes?symbols=$([Uri]::EscapeDataString($syms))&fields=quote,reference,regular" @{ Authorization = "Bearer $($s.accessToken)" }
        if ($r.Status -eq 401) { throw 'NOT_CONNECTED' }
        $res.StatusCode = $r.Status
        Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes($r.Text)) 'application/json; charset=utf-8' $false
      }
      # Recent bars (live, no delay) for a futures root like /NQ: Schwab pricehistory in 1/5/10/15/30-minute bars.
      '/schwab/history' {
        $sym = [string]$req.QueryString['symbol']; $freq = [string]$req.QueryString['freq']
        $start = [string]$req.QueryString['start']; $end = [string]$req.QueryString['end']
        if ($sym -notmatch '^/[A-Za-z0-9]{1,8}$' -or $freq -notin '1', '5', '10', '15', '30' -or $start -notmatch '^\d{10,14}$' -or $end -notmatch '^\d{10,14}$') { Send-Json $res @{ error = 'bad request' } 400; return }
        $s = Get-SchwabSession
        $r = Invoke-Http 'GET' "$schwabApi/marketdata/v1/pricehistory?symbol=$([Uri]::EscapeDataString($sym))&periodType=day&frequencyType=minute&frequency=$freq&startDate=$start&endDate=$end&needExtendedHoursData=true" @{ Authorization = "Bearer $($s.accessToken)" }
        if ($r.Status -eq 401) { throw 'NOT_CONNECTED' }
        $res.StatusCode = $r.Status
        Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes($r.Text)) 'application/json; charset=utf-8' $false
      }
      # Price history for a stock, ETF or index (AAPL, BRK/B, $SPX): Schwab pricehistory, regular hours only.
      # type: minute (freq 1/5/10/15/30), daily or weekly (freq 1). start/end: ms.
      '/schwab/bars' {
        $sym = [string]$req.QueryString['symbol']; $type = [string]$req.QueryString['type']; $freq = [string]$req.QueryString['freq']
        $start = [string]$req.QueryString['start']; $end = [string]$req.QueryString['end']
        $okFreq = ($type -eq 'minute' -and $freq -in '1', '5', '10', '15', '30') -or ($type -in 'daily', 'weekly' -and $freq -eq '1')
        if ($sym -notmatch '^\$?[A-Za-z0-9./]{1,12}$' -or -not $okFreq -or $start -notmatch '^\d{10,14}$' -or $end -notmatch '^\d{10,14}$') { Send-Json $res @{ error = 'bad request' } 400; return }
        $period = if ($type -eq 'minute') { 'day' } else { 'year' }
        $s = Get-SchwabSession
        $r = Invoke-Http 'GET' "$schwabApi/marketdata/v1/pricehistory?symbol=$([Uri]::EscapeDataString($sym))&periodType=$period&frequencyType=$type&frequency=$freq&startDate=$start&endDate=$end&needExtendedHoursData=false" @{ Authorization = "Bearer $($s.accessToken)" }
        if ($r.Status -eq 401) { throw 'NOT_CONNECTED' }
        $res.StatusCode = $r.Status
        Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes($r.Text)) 'application/json; charset=utf-8' $false
      }
      # Options (pricing only): the list of expiry dates, and the chain (every strike, calls and puts) for a date range.
      # symbol: a stock/ETF ticker, or an index like $SPX. Both read market data only.
      { $_ -in '/schwab/expirations', '/schwab/chains' } {
        $sym = [string]$req.QueryString['symbol']
        if ($sym -notmatch '^\$?[A-Za-z0-9./\-]{1,12}$') { Send-Json $res @{ error = 'bad symbol' } 400; return }
        $s = Get-SchwabSession
        $q = "symbol=$([Uri]::EscapeDataString($sym))"
        if ($req.Url.AbsolutePath -eq '/schwab/expirations') { $url = "$schwabApi/marketdata/v1/expirationchain?$q" }
        else {
          $from = [string]$req.QueryString['from']; $to = [string]$req.QueryString['to']
          if ($from -notmatch '^\d{4}-\d{2}-\d{2}$' -or $to -notmatch '^\d{4}-\d{2}-\d{2}$') { Send-Json $res @{ error = 'from and to dates (yyyy-mm-dd) are needed' } 400; return }
          # put=1: puts only (the put-selling scanner), half the size of a full chain.
          $ct = if ([string]$req.QueryString['put'] -eq '1') { 'PUT' } else { 'ALL' }
          $url = "$schwabApi/marketdata/v1/chains?$q&contractType=$ct&includeUnderlyingQuote=true&strategy=SINGLE&fromDate=$from&toDate=$to"
          $sc = [string]$req.QueryString['strikes']
          if ($sc -match '^\d{1,3}$') { $url += "&strikeCount=$sc" }
        }
        $r = Invoke-Http 'GET' $url @{ Authorization = "Bearer $($s.accessToken)" }
        if ($r.Status -eq 401) { throw 'NOT_CONNECTED' }
        $res.StatusCode = $r.Status
        Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes($r.Text)) 'application/json; charset=utf-8' $false
      }
      '/schwab/optstats' {
        $sym = [string]$req.QueryString['symbol']
        if ($sym -notmatch '^\$?[A-Za-z0-9./\-]{1,12}$') { Send-Json $res @{ error = 'bad symbol' } 400; return }
        Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes((Get-OptionStats $sym))) 'application/json; charset=utf-8' $false
      }
      default { Send-Json $res @{ error = 'not found' } 404 }
    }
  } catch {
    if ("$_" -eq 'NOT_CONNECTED') { Send-Json $res @{ error = 'NOT_CONNECTED' } 401 }
    else { Write-Host "Schwab error: $_"; Send-Json $res @{ error = 'Schwab request failed' } 502 }
  } finally {
    if ($locked) { [Threading.Monitor]::Exit($shared.SchwabLock) }
  }
}
$root = $PSScriptRoot
$yahoo = 'https://query1.finance.yahoo.com/'
$ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'; '.json' = 'application/json'; '.md' = 'text/plain; charset=utf-8'
}

function Send-Bytes($res, [byte[]]$bytes, $type, $isHead) {
  $res.ContentType = $type
  $res.Headers.Add('Cache-Control', 'no-store')
  $res.ContentLength64 = $bytes.Length
  if (-not $isHead) { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
}

# ---------------------------------------------------------------------------------------------
# Implied volatility from Yahoo options chains (/iv/<symbol>). Yahoo's options endpoint needs a session
# cookie + "crumb"; both are fetched once and reused (refreshed if Yahoo rejects them).
# Returns the 30-day at-the-money IV: the expiry closest to 30 days out (at least 7 days), averaging the
# call and put IV at the strike nearest the current price.
# ---------------------------------------------------------------------------------------------
# The cookie jar and crumb live in $shared (YfJar, YfCrumb) so every request thread uses the same session.
function Get-YahooText($url) {
  $req = [Net.HttpWebRequest]::Create($url)
  $req.UserAgent = $ua; $req.CookieContainer = $shared.YfJar; $req.Timeout = 15000
  $req.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
  try { $resp = $req.GetResponse() } catch [Net.WebException] { $resp = $_.Exception.Response; if (-not $resp) { throw } }
  $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $t = $sr.ReadToEnd(); $code = [int]$resp.StatusCode; $resp.Close()
  return @{ Status = $code; Text = $t }
}
function Get-YahooCrumb($stale) {
  # Returns the cached crumb unless it is missing or equals $stale (the one Yahoo just rejected). Only one thread
  # renews at a time; threads waiting on the lock pick up the crumb the first one fetched.
  $c = $shared.YfCrumb
  if ($c -and $c -ne $stale) { return $c }
  [Threading.Monitor]::Enter($shared.YfLock)
  try {
    $c = $shared.YfCrumb
    if ($c -and $c -ne $stale) { return $c }
    $null = Get-YahooText 'https://fc.yahoo.com/'          # sets the session cookie (the page itself is a 404)
    $c = Get-YahooText 'https://query1.finance.yahoo.com/v1/test/getcrumb'
    if ($c.Status -ne 200 -or -not $c.Text) { throw 'Could not get a Yahoo session' }
    $shared.YfCrumb = $c.Text.Trim()
    return $shared.YfCrumb
  } finally { [Threading.Monitor]::Exit($shared.YfLock) }
}
function Get-YahooOptions($symbol, $date) {
  $q = if ($date) { "&date=$date" } else { '' }
  $crumb = $null
  for ($try = 0; $try -lt 2; $try++) {
    $crumb = Get-YahooCrumb $(if ($try -gt 0) { $crumb } else { $null })
    $r = Get-YahooText ("https://query1.finance.yahoo.com/v7/finance/options/$([Uri]::EscapeDataString($symbol))?crumb=$([Uri]::EscapeDataString($crumb))$q")
    if ($r.Status -ne 401) { return $r }
  }
  return $r
}
function Get-AtmIv($symbol) {
  $r = Get-YahooOptions $symbol $null
  if ($r.Status -ne 200) { return @{ error = "Yahoo returned $($r.Status)" } }
  $res = @(($r.Text | ConvertFrom-Json).optionChain.result)[0]
  if (-not $res -or -not $res.expirationDates) { return @{ error = 'No listed options for this symbol' } }
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $exp = $res.expirationDates | Where-Object { $_ - $now -ge 7 * 86400 } | Sort-Object { [Math]::Abs(($_ - $now) - 30 * 86400) } | Select-Object -First 1
  if (-not $exp) { return @{ error = 'No expiry far enough out' } }
  $r2 = Get-YahooOptions $symbol $exp
  $res2 = @(($r2.Text | ConvertFrom-Json).optionChain.result)[0]
  $px = $res2.quote.regularMarketPrice
  $chain = $res2.options[0]
  $strikes = @($chain.calls | ForEach-Object { $_.strike }) + @($chain.puts | ForEach-Object { $_.strike }) | Sort-Object -Unique
  $atm = $strikes | Sort-Object { [Math]::Abs($_ - $px) } | Select-Object -First 1
  $ivs = @($chain.calls + $chain.puts | Where-Object { $_.strike -eq $atm -and $_.impliedVolatility -gt 0.001 } | ForEach-Object { $_.impliedVolatility })
  if (-not $ivs.Count) { return @{ error = 'No usable at-the-money quotes right now' } }
  $iv = ($ivs | Measure-Object -Average).Average * 100
  return @{ iv = [Math]::Round($iv, 2); strike = $atm; price = $px; expiry = $exp; days = [Math]::Round(($exp - $now) / 86400) }
}

# Earnings dates for /earn/<symbol>, for the chart's "Show earnings" markers. Two Yahoo sources, both needing the
# session crumb: the company summary (next earnings date + estimates, last 4 reports) and the earnings calendar
# (reports back to the 1990s, but it can stop early). Returned raw as {"summary": .., "history": ..}; the app merges
# them. Kept 6 hours per symbol (earnings dates rarely change).
function Get-YahooPostText($url, $json) {
  $req = [Net.HttpWebRequest]::Create($url)
  $req.Method = 'POST'; $req.UserAgent = $ua; $req.CookieContainer = $shared.YfJar; $req.Timeout = 15000
  $req.ContentType = 'application/json'
  $req.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
  $b = [Text.Encoding]::UTF8.GetBytes($json); $req.ContentLength = $b.Length
  $st = $req.GetRequestStream(); $st.Write($b, 0, $b.Length); $st.Close()
  try { $resp = $req.GetResponse() } catch [Net.WebException] { $resp = $_.Exception.Response; if (-not $resp) { throw } }
  $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $t = $sr.ReadToEnd(); $code = [int]$resp.StatusCode; $resp.Close()
  return @{ Status = $code; Text = $t }
}
function Get-Earnings($symbol) {
  $c = $shared.Earn[$symbol]
  if ($c -and ((Get-Date) - $c.At).TotalHours -lt 6) { return $c.Text }
  $s = [Uri]::EscapeDataString($symbol)
  $body = '{"sortType":"DESC","entityIdType":"earnings","sortField":"startdatetime","includeFields":["ticker","startdatetime","startdatetimetype","epsestimate","epsactual","epssurprisepct"],"query":{"operator":"eq","operands":["ticker",' + (ConvertTo-Json $symbol) + ']},"offset":0,"size":250}'
  $crumb = $null
  for ($try = 0; $try -lt 2; $try++) {
    $crumb = Get-YahooCrumb $(if ($try -gt 0) { $crumb } else { $null })
    $q = [Uri]::EscapeDataString($crumb)
    $sum = Get-YahooText "https://query1.finance.yahoo.com/v10/finance/quoteSummary/$($s)?modules=calendarEvents,earnings&crumb=$q"
    if ($sum.Status -eq 401) { continue }
    $hist = Get-YahooPostText "https://query1.finance.yahoo.com/v1/finance/visualization?crumb=$q" $body
    break
  }
  $part = { param($r) if ($r -and $r.Status -eq 200 -and $r.Text.TrimStart().StartsWith('{')) { $r.Text } else { 'null' } }
  $text = '{"summary":' + (& $part $sum) + ',"history":' + (& $part $hist) + '}'
  if ($sum.Status -eq 200 -or ($hist -and $hist.Status -eq 200)) { $shared.Earn[$symbol] = @{ At = Get-Date; Text = $text } }
  return $text
}

function Invoke-Yahoo($pathAndQuery) {
  # Only ever talks to query1.finance.yahoo.com: the path is appended to a fixed host, so this is not an open proxy.
  $req = [Net.HttpWebRequest]::Create($yahoo + $pathAndQuery)
  $req.UserAgent = $ua
  $req.Accept = 'application/json'
  $req.Timeout = 12000
  $req.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
  try { $resp = $req.GetResponse() }
  catch [Net.WebException] { $resp = $_.Exception.Response; if (-not $resp) { throw } }
  $ms = New-Object IO.MemoryStream
  $resp.GetResponseStream().CopyTo($ms)
  $status = [int]$resp.StatusCode
  $resp.Close()
  return @{ Status = $status; Bytes = $ms.ToArray() }
}

# U.S. Treasury daily par yield curve (/ust/<year>): the official end-of-day yields for every maturity (1 month to
# 30 years), one CSV per year from home.treasury.gov. Past years are cached for the session; the current year for 30 min.
function Get-TreasuryYear([int]$year) {
  $ustCache = $shared.Ust   # synchronized, shared by all request threads
  $now = Get-Date
  $c = $ustCache[$year]
  if ($c -and ($year -lt $now.Year -or ($now - $c.At).TotalMinutes -lt 30)) { return $c.Bytes }
  $url = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/$year/all?type=daily_treasury_yield_curve&field_tdr_date_value=$year&page&_format=csv"
  $req = [Net.HttpWebRequest]::Create($url)
  $req.UserAgent = $ua
  $req.Timeout = 20000
  $req.AutomaticDecompression = [Net.DecompressionMethods]::GZip -bor [Net.DecompressionMethods]::Deflate
  $resp = $req.GetResponse()
  $ms = New-Object IO.MemoryStream
  $resp.GetResponseStream().CopyTo($ms)
  $resp.Close()
  $bytes = $ms.ToArray()
  $ustCache[$year] = @{ At = $now; Bytes = $bytes }
  return $bytes
}

function Get-SettingsSavedAt {
  # Top-level "savedAt" of the settings file (as JSON number text) without sending the file. sync.js writes
  # {"app":..,"version":..,"savedAt":N,"data":{...}}, so the first few KB normally hold it: match only simple
  # top-level key/value pairs before it, so a nested "savedAt" can never be picked up. Otherwise parse the file.
  $fs = [IO.File]::Open($userFile, 'Open', 'Read', 'ReadWrite')
  try { $buf = New-Object byte[] 4096; $n = $fs.Read($buf, 0, $buf.Length) } finally { $fs.Close() }
  $head = [Text.Encoding]::UTF8.GetString($buf, 0, $n).TrimStart([char]0xFEFF)
  $m = [regex]::Match($head, '^\s*\{(?:\s*"[A-Za-z0-9_]*"\s*:\s*(?:"[^"\\]*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\s*,)*?\s*"savedAt"\s*:\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*[,}]')
  if ($m.Success) { return $m.Groups[1].Value }
  $v = ([IO.File]::ReadAllText($userFile) | ConvertFrom-Json).savedAt
  if ($v -is [ValueType] -and $v -isnot [bool]) {
    $d = [double]$v
    if ($d -eq [Math]::Floor($d) -and [Math]::Abs($d) -lt 9e15) { return ([long]$d).ToString([Globalization.CultureInfo]::InvariantCulture) }
    return $d.ToString('R', [Globalization.CultureInfo]::InvariantCulture)
  }
  return '0'
}

# ---------------------------------------------------------------------------------------------
# Phone alerts (optional; off until turned on in Chart settings > Phone alerts). The server watches every price alert
# on every chart, even with the browser closed, and when one is crossed sends a notification through ntfy.sh to the
# ntfy phone app subscribed to this computer's private topic. Pricing only: just the symbol, level, price and time
# are sent. Per computer (so two computers sharing OneDrive don't both send): %LOCALAPPDATA%\Candlewick\alerts.json
# = {enabled, topic, alerts: [...the browser's armed alerts...], fired: {key: unix time}}. Never in the share zip
# or the backup. The browser sends the armed alerts (PUT /alerts/watch, with where each price comes from), reports
# alerts it saw cross itself (POST /alerts/fired: sent once), and reads back the ones the server fired (GET).
# Prices: Yahoo (one request per 20 symbols), Schwab futures (if connected, else Yahoo), Binance, Hyperliquid;
# every 20 s while any alert is armed, nothing otherwise.
# ---------------------------------------------------------------------------------------------
function Read-AlertsState {
  # ok = $false only if the file exists but couldn't be read (e.g. caught mid-replace three times in a row).
  $s = @{ enabled = $false; topic = ''; alerts = @(); fired = @{}; ok = $true }
  if (Test-Path $alertsFile) {
    $o = $null
    for ($try = 0; $try -lt 3 -and -not $o; $try++) {
      try { $o = [IO.File]::ReadAllText($alertsFile) | ConvertFrom-Json } catch { Start-Sleep -Milliseconds 60 }
    }
    if (-not $o) { $s.ok = $false }
    if ($o) {
      $s.enabled = [bool]$o.enabled; $s.topic = [string]$o.topic
      if ($o.alerts) { $s.alerts = @($o.alerts) }
      if ($o.fired) { foreach ($p in $o.fired.PSObject.Properties) { $s.fired[$p.Name] = $p.Value } }
    }
  }
  return $s
}
function Save-AlertsState($s) {
  New-Item -ItemType Directory -Force $schwabDir | Out-Null
  $out = @{ enabled = [bool]$s.enabled; topic = [string]$s.topic; alerts = @($s.alerts); fired = $s.fired }
  $tmp = "$alertsFile.tmp"
  [IO.File]::WriteAllText($tmp, (ConvertTo-Json $out -Depth 6 -Compress), (New-Object Text.UTF8Encoding $false))
  Move-Item -Force $tmp $alertsFile
}
function New-NtfyTopic {
  # 'candlewick-' + 16 random letters/digits (~82 bits): nobody can guess it.
  $chars = 'abcdefghijkmnpqrstuvwxyz23456789'; $b = New-Object byte[] 16
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  'candlewick-' + (-join ($b | ForEach-Object { $chars[$_ % $chars.Length] }))
}
function Send-Ntfy($topic, $title, $message) {
  # JSON publishing, so the title can hold any characters. Returns the HTTP status.
  $body = ConvertTo-Json @{ topic = $topic; title = $title; message = $message; tags = @('bell'); priority = 4 } -Compress
  $r = Invoke-Http 'POST' $ntfyBase @{} $body 'application/json; charset=utf-8'
  return $r.Status
}
function Format-AlertPrice($v, $dp) {
  $d = [Math]::Max(0, [Math]::Min(8, [int]$dp))
  ([double]$v).ToString("N$d", [Globalization.CultureInfo]::InvariantCulture)
}
# Marks an alert fired (once, whether the server or the browser saw it cross) and sends the phone notification.
# Returns $true if a notification was sent now.
function Send-AlertFired($a, $price) {
  [Threading.Monitor]::Enter($shared.AlertLock)
  try {
    $s = Read-AlertsState
    if ($s.fired.ContainsKey([string]$a.key)) { return $false }
    $s.fired[[string]$a.key] = Get-Now
    Save-AlertsState $s
  } finally { [Threading.Monitor]::Exit($shared.AlertLock) }
  if (-not $s.enabled -or -not $s.topic) { return $false }
  $lvl = Format-AlertPrice $a.level $a.dp; $px = Format-AlertPrice $price $a.dp
  $when = (Get-Date).ToString('h:mm tt', [Globalization.CultureInfo]::InvariantCulture)
  $code = Send-Ntfy $s.topic "$($a.label) crossed $lvl" "Last $px at $when (Candlewick price alert)"
  if ($code -ne 200) { $shared.AlertError = "ntfy answered HTTP $code" }
  return $code -eq 200
}
# Latest prices for the alerts: hashtable 'src|q' -> price.
function Get-AlertPrices($alerts) {
  $out = @{}
  $yq = New-Object Collections.Generic.HashSet[string]
  foreach ($a in $alerts) { if ($a.src -eq 'yahoo') { [void]$yq.Add([string]$a.q) } }
  # Schwab futures roots (live), falling back to their Yahoo twins if Schwab isn't connected.
  $roots = @($alerts | Where-Object { $_.src -eq 'schwab' } | ForEach-Object { [string]$_.q } | Select-Object -Unique)
  if ($roots.Count) {
    $ok = $false
    try {
      $s = Get-SchwabSession
      $r = Invoke-Http 'GET' "$schwabApi/marketdata/v1/quotes?symbols=$([Uri]::EscapeDataString($roots -join ','))&fields=quote,reference" @{ Authorization = "Bearer $($s.accessToken)" }
      if ($r.Status -eq 200) {
        $j = $r.Text | ConvertFrom-Json
        foreach ($p in $j.PSObject.Properties) {
          $root = if ($p.Value.reference -and $p.Value.reference.product) { [string]$p.Value.reference.product } else { $p.Name }
          if ($p.Value.quote -and $p.Value.quote.lastPrice) { $out["schwab|$root"] = [double]$p.Value.quote.lastPrice }
        }
        $ok = $true
      }
    } catch {}
    foreach ($a in $alerts) { if ($a.src -eq 'schwab' -and -not $out.ContainsKey("schwab|$($a.q)") -and $a.y) { [void]$yq.Add([string]$a.y) } }
  }
  $ys = @($yq)
  for ($k = 0; $k -lt $ys.Count; $k += 20) {
    $chunk = $ys[$k..([Math]::Min($k + 19, $ys.Count - 1))]
    try {
      $r = Invoke-Yahoo ("v7/finance/spark?symbols=" + (($chunk | ForEach-Object { [Uri]::EscapeDataString($_) }) -join ',') + '&range=1d&interval=1d')
      if ($r.Status -eq 200) {
        $j = [Text.Encoding]::UTF8.GetString($r.Bytes) | ConvertFrom-Json
        foreach ($row in @($j.spark.result)) {
          $m = $row.response[0].meta
          if ($m -and $m.regularMarketPrice) { $out["yahoo|$($row.symbol)"] = [double]$m.regularMarketPrice }
        }
      }
    } catch {}
  }
  foreach ($a in $alerts) { if ($a.src -eq 'schwab' -and -not $out.ContainsKey("schwab|$($a.q)") -and $a.y -and $out.ContainsKey("yahoo|$($a.y)")) { $out["schwab|$($a.q)"] = $out["yahoo|$($a.y)"] } }
  foreach ($q in @($alerts | Where-Object { $_.src -eq 'binance' } | ForEach-Object { [string]$_.q } | Select-Object -Unique)) {
    try {
      $r = Invoke-Http 'GET' "https://data-api.binance.vision/api/v3/ticker/price?symbol=$([Uri]::EscapeDataString($q))"
      if ($r.Status -eq 200) { $out["binance|$q"] = [double](($r.Text | ConvertFrom-Json).price) }
    } catch {}
  }
  $coins = @($alerts | Where-Object { $_.src -eq 'hyperliquid' } | ForEach-Object { [string]$_.q } | Select-Object -Unique)
  foreach ($dex in @($coins | ForEach-Object { if ($_.Contains(':')) { $_.Split(':')[0] } else { '' } } | Select-Object -Unique)) {
    try {
      $body = if ($dex) { ConvertTo-Json @{ type = 'allMids'; dex = $dex } -Compress } else { '{"type":"allMids"}' }
      $r = Invoke-Http 'POST' 'https://api.hyperliquid.xyz/info' @{} $body 'application/json'
      if ($r.Status -eq 200) {
        $j = $r.Text | ConvertFrom-Json
        foreach ($c in $coins) { $v = $j.$c; if ($v) { $out["hyperliquid|$c"] = [double]$v } }
      }
    } catch {}
  }
  return $out
}
# Runs for as long as the server does (on its own runspace). Fires an alert when the price crosses its level
# between two checks, in either direction (the same rule as the chart).
function Watch-Alerts {
  $last = @{}
  while ($true) {
    $wait = 20
    try {
      $s = Read-AlertsState
      $armed = @($s.alerts | Where-Object { $_ -and -not $s.fired.ContainsKey([string]$_.key) })
      if ($s.enabled -and $s.topic -and $armed.Count) {
        $px = Get-AlertPrices $armed
        foreach ($a in $armed) {
          $p = $px["$($a.src)|$($a.q)"]
          if ($null -eq $p -or $p -le 0) { continue }
          if ($a.inv) { $p = 1 / $p }
          $k = [string]$a.key; $prev = $last[$k]; $last[$k] = $p
          if ($null -eq $prev) { continue }
          $lvl = [double]$a.level
          if (($prev -lt $lvl -and $p -ge $lvl) -or ($prev -gt $lvl -and $p -le $lvl)) { $null = Send-AlertFired $a $p }
        }
        $shared.AlertCheck = Get-Now
      } elseif ($s.ok) { $wait = 30; $last = @{} }   # off or nothing armed: start fresh next time (no stale prices)
    } catch { $shared.AlertError = "$_" }
    Start-Sleep -Seconds $wait
  }
}
function Invoke-AlertsRoute($ctx) {
  $req = $ctx.Request; $res = $ctx.Response
  $hostOk = @("localhost:$Port", "127.0.0.1:$Port") -contains $req.Headers['Host']
  if (-not $hostOk -or $req.Headers['X-Candlewick'] -ne '1') { Send-Json $res @{ error = 'forbidden' } 403; return }
  $route = "$($req.HttpMethod) $($req.Url.AbsolutePath)"
  switch ($route) {
    'GET /alerts/status' {
      $s = Read-AlertsState
      Send-Json $res @{ enabled = $s.enabled; topic = $s.topic; watching = @($s.alerts | Where-Object { $_ -and -not $s.fired.ContainsKey([string]$_.key) }).Count
        lastCheck = $shared.AlertCheck; error = $shared.AlertError; server = $ntfyBase }
    }
    'POST /alerts/config' {
      $b = (Read-Body $req) | ConvertFrom-Json
      [Threading.Monitor]::Enter($shared.AlertLock)
      try {
        $s = Read-AlertsState
        if ($b.newTopic -or -not $s.topic) { $s.topic = New-NtfyTopic }
        if ($null -ne $b.enabled) { $s.enabled = [bool]$b.enabled }
        Save-AlertsState $s
      } finally { [Threading.Monitor]::Exit($shared.AlertLock) }
      $shared.AlertError = $null
      Send-Json $res @{ enabled = $s.enabled; topic = $s.topic }
    }
    'POST /alerts/test' {
      $s = Read-AlertsState
      if (-not $s.topic) { Send-Json $res @{ error = 'Turn phone alerts on first.' } 400; return }
      $code = Send-Ntfy $s.topic 'Candlewick test' "Phone alerts are working. Price alerts on this computer will show up here."
      Send-Json $res @{ ok = ($code -eq 200); status = $code } $(if ($code -eq 200) { 200 } else { 502 })
    }
    'PUT /alerts/watch' {
      $b = (Read-Body $req) | ConvertFrom-Json
      $list = @($b.alerts | Where-Object { $_ -and $_.key -and $_.src -in 'yahoo', 'schwab', 'binance', 'hyperliquid' } | Select-Object -First 500)
      [Threading.Monitor]::Enter($shared.AlertLock)
      try {
        $s = Read-AlertsState
        $s.alerts = $list
        $keep = @{}; foreach ($a in $list) { $k = [string]$a.key; if ($s.fired.ContainsKey($k)) { $keep[$k] = $s.fired[$k] } }
        $s.fired = $keep   # forget fired alerts the browser no longer lists (marked triggered, re-armed or deleted)
        Save-AlertsState $s
      } finally { [Threading.Monitor]::Exit($shared.AlertLock) }
      Send-Json $res @{ ok = $true; fired = @($keep.Keys) }
    }
    'GET /alerts/fired' { $s = Read-AlertsState; Send-Json $res @{ fired = @($s.fired.Keys) } }
    'POST /alerts/fired' {
      $a = (Read-Body $req) | ConvertFrom-Json
      if (-not $a.key) { Send-Json $res @{ error = 'bad request' } 400; return }
      Send-Json $res @{ sent = (Send-AlertFired $a ([double]$a.price)) }
    }
    default { Send-Json $res @{ error = 'not found' } 404 }
  }
}

function Invoke-Request($ctx) {
  # Handles one request (runs on a RunspacePool thread). Always closes the response; never throws.
  $res = $ctx.Response
  $isHead = $ctx.Request.HttpMethod -eq 'HEAD'
  try {
    $raw = $ctx.Request.Url.PathAndQuery
    if ($raw.StartsWith('/schwab/')) {
      Invoke-SchwabRoute $ctx
      return
    }
    if ($raw.StartsWith('/alerts/')) {
      Invoke-AlertsRoute $ctx
      return
    }
    if ($ctx.Request.Url.AbsolutePath -eq '/userdata') {
      # Only Candlewick itself on this machine may read or write your settings.
      $hostOk = @("localhost:$Port", "127.0.0.1:$Port") -contains $ctx.Request.Headers['Host']
      if (-not $hostOk -or $ctx.Request.Headers['X-Candlewick'] -ne '1') { Send-Json $res @{ error = 'forbidden' } 403; return }
      # Reads and writes of the settings file take turns, so a read never meets a half-replaced file.
      [Threading.Monitor]::Enter($shared.UserLock)
      try {
        if ($ctx.Request.HttpMethod -eq 'GET') {
          if (-not (Test-Path $userFile)) { Send-Json $res @{ missing = $true } 404 }
          elseif ($ctx.Request.QueryString['meta'] -eq '1') {
            # Cheap "has it changed?" check: {"savedAt": N} instead of the whole file.
            Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes('{"savedAt":' + (Get-SettingsSavedAt) + '}')) 'application/json; charset=utf-8' $false
          }
          else { Send-Bytes $res ([IO.File]::ReadAllBytes($userFile)) 'application/json; charset=utf-8' $false }
        } elseif ($ctx.Request.HttpMethod -eq 'PUT') {
          $body = Read-Body $ctx.Request
          if ($body.Length -gt 20MB -or -not $body.TrimStart().StartsWith('{')) { Send-Json $res @{ error = 'bad settings data' } 400; return }
          New-Item -ItemType Directory -Force $userDir | Out-Null
          $tmp = "$userFile.tmp"
          [IO.File]::WriteAllText($tmp, $body, (New-Object Text.UTF8Encoding $false))
          Move-Item -Force $tmp $userFile   # replace in one step so a half-written file is never left behind
          Send-Json $res @{ ok = $true; file = $userFile }
        } else { Send-Json $res @{ error = 'GET or PUT only' } 405 }
      } finally { [Threading.Monitor]::Exit($shared.UserLock) }
      return
    }
    if ($raw.StartsWith('/iv/')) {
      $sym = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.Substring(4))
      if ($sym -notmatch '^[A-Za-z0-9.^=\-]{1,20}$') { Send-Json $res @{ error = 'bad symbol' } 400; return }
      $out = Get-AtmIv $sym
      Send-Json $res $out $(if ($out.error) { 404 } else { 200 })
      return
    }
    # A Yahoo options chain, as Yahoo sends it (/yfo/<symbol>?date=<expiry unix time, optional>): the put-selling
    # scanner reads strikes, bids/asks, IV and open interest from it, plus the quote's next earnings date.
    # (The Android app and the WordPress plugin answer the same route.)
    if ($raw.StartsWith('/yfo/')) {
      $sym = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.Substring(5))
      $date = [string]$ctx.Request.QueryString['date']
      if ($sym -notmatch '^[A-Za-z0-9.^=\-]{1,20}$' -or ($date -and $date -notmatch '^\d{9,11}$')) { Send-Json $res @{ error = 'bad request' } 400; return }
      $r = Get-YahooOptions $sym $date
      $res.StatusCode = $r.Status
      Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes($r.Text)) 'application/json; charset=utf-8' $isHead
      return
    }
    if ($raw.StartsWith('/earn/')) {
      $sym = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.Substring(6))
      if ($sym -notmatch '^[A-Za-z0-9.^=\-]{1,20}$') { Send-Json $res @{ error = 'bad symbol' } 400; return }
      Send-Bytes $res ([Text.Encoding]::UTF8.GetBytes((Get-Earnings $sym))) 'application/json; charset=utf-8' $isHead
      return
    }
    if ($ctx.Request.Url.AbsolutePath -match '^/ust/(\d{4})$') {
      $y = [int]$Matches[1]
      if ($y -lt 1990 -or $y -gt (Get-Date).Year) { Send-Json $res @{ error = 'year out of range' } 400; return }
      Send-Bytes $res (Get-TreasuryYear $y) 'text/csv; charset=utf-8' $isHead
      return
    }
    if ($raw.StartsWith('/yf/')) {
      $r = Invoke-Yahoo $raw.Substring(4)
      $res.StatusCode = $r.Status
      Send-Bytes $res $r.Bytes 'application/json; charset=utf-8' $isHead
      return
    }
    $path = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
    if ($path -eq '') { $path = 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $path))
    if ($file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path $file -PathType Leaf)) {
      $ext = [IO.Path]::GetExtension($file).ToLower()
      $type = if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' }
      Send-Bytes $res ([IO.File]::ReadAllBytes($file)) $type $isHead
    } else {
      $res.StatusCode = 404
    }
  } catch {
    try { Write-Host "Request error ($($ctx.Request.Url.PathAndQuery)): $_" } catch {}
    try { $res.StatusCode = 502 } catch {}
  } finally {
    try { $res.Close() } catch {}
  }
}

# ---------------------------------------------------------------------------------------------
# Requests are handled in parallel by a pool of runspaces, so a slow Yahoo/Treasury/Schwab call no longer holds up
# static files, /userdata or other price requests. Each runspace gets the functions above plus the script
# variables they use; $shared (synchronized) holds the state they share.
# ---------------------------------------------------------------------------------------------
$poolFunctions = 'Get-SchwabPass', 'Get-SchwabKeys', 'Protect-SchwabShared', 'Unprotect-SchwabShared', 'ConvertTo-SchwabHash', 'Read-SchwabState', 'Save-SchwabState', 'Get-Now', 'Invoke-Http', 'Get-BasicAuth', 'Save-Tokens',
  'Get-SchwabSession', 'Get-OptionStats', 'Send-Json', 'Read-Body', 'Invoke-SchwabRoute', 'Send-Bytes', 'Get-YahooText', 'Get-YahooCrumb',
  'Get-YahooOptions', 'Get-AtmIv', 'Get-YahooPostText', 'Get-Earnings', 'Invoke-Yahoo', 'Get-TreasuryYear', 'Get-SettingsSavedAt', 'Invoke-Request',
  'Read-AlertsState', 'Save-AlertsState', 'New-NtfyTopic', 'Send-Ntfy', 'Format-AlertPrice', 'Send-AlertFired', 'Get-AlertPrices', 'Watch-Alerts', 'Invoke-AlertsRoute'
$poolVariables = 'Port', 'userDir', 'userFile', 'schwabApi', 'schwabDir', 'schwabFile', 'sharedSchwabFile', 'passFile', 'refreshLifetime', 'alertsFile', 'ntfyBase',
  'root', 'yahoo', 'ua', 'types', 'shared'
$iss = [Management.Automation.Runspaces.InitialSessionState]::CreateDefault()
foreach ($fn in $poolFunctions) {
  $iss.Commands.Add((New-Object Management.Automation.Runspaces.SessionStateFunctionEntry($fn, (Get-Item "function:$fn").Definition)))
}
foreach ($vn in $poolVariables) {
  $iss.Variables.Add((New-Object Management.Automation.Runspaces.SessionStateVariableEntry($vn, (Get-Variable $vn -ValueOnly), '')))
}
$pool = [RunspaceFactory]::CreateRunspacePool(1, 8, $iss, $Host)   # $Host: Write-Host from a request still shows here
$pool.Open()
$jobs = New-Object Collections.ArrayList
# Phone alerts: the watcher gets a runspace of its own (it sleeps between checks and does nothing while phone
# alerts are off), so it never takes a request thread.
$alertRs = [RunspaceFactory]::CreateRunspace($Host, $iss); $alertRs.Open()
$alertPs = [PowerShell]::Create(); $alertPs.Runspace = $alertRs
$null = $alertPs.AddCommand('Watch-Alerts').BeginInvoke()

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Candlewick running at http://localhost:$Port/  (Ctrl+C to stop)"
try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    # Tidy up finished requests.
    for ($i = $jobs.Count - 1; $i -ge 0; $i--) {
      $j = $jobs[$i]
      if ($j.Handle.IsCompleted) {
        try { $null = $j.PS.EndInvoke($j.Handle) } catch { Write-Host "Request error: $_" }
        $j.PS.Dispose()
        $jobs.RemoveAt($i)
      }
    }
    try {
      $ps = [PowerShell]::Create()
      $ps.RunspacePool = $pool
      $null = $ps.AddCommand('Invoke-Request').AddArgument($ctx)
      $null = $jobs.Add(@{ PS = $ps; Handle = $ps.BeginInvoke() })
    } catch {
      Write-Host "Request error ($($ctx.Request.Url.PathAndQuery)): $_"
      try { $ctx.Response.StatusCode = 500 } catch {}
      try { $ctx.Response.Close() } catch {}
    }
  }
} finally {
  $listener.Stop()
  try { $alertPs.Stop(); $alertPs.Dispose(); $alertRs.Close() } catch {}
  try { $pool.Close(); $pool.Dispose() } catch {}
}
