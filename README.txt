Candlewick Charts
=================

A charting app for stocks, futures, crypto, bonds and forex that runs on your own Windows computer.
Pricing only: it shows charts and quotes and can't trade or see any account.

Getting started
---------------
1. Unzip this folder somewhere you'll keep it (for example Documents\Candlewick).
   Right-click the zip > Extract All. Don't run it from inside the zip.
2. Double-click "Start Candlewick.cmd".
   A small minimized window called "Candlewick server" starts, and the app opens in your web browser
   at http://localhost:8090. Leave that window open while you use Candlewick; close it to stop.
3. Optional: right-click "Start Candlewick.cmd" > Send to > Desktop (create shortcut), and give the
   shortcut the icon candlewick.ico (shortcut Properties > Change Icon).

If Windows shows "Windows protected your PC", click More info > Run anyway (the files are plain
scripts you can open in Notepad). Nothing is installed; it uses the PowerShell that comes with Windows.

Your settings
-------------
Your watchlists, drawings, indicators and theme save automatically to the "userdata" folder inside
this folder. To move them to another computer, copy the whole Candlewick folder (or keep it in
OneDrive / Dropbox so every computer shares it).

Data
----
- Stocks, ETFs, indexes and futures: Yahoo Finance (futures are about 10 minutes delayed).
- Crypto: Binance spot; perpetuals: Hyperliquid.
- US Treasury yields: home.treasury.gov.
All free; no accounts or keys needed.

Optional: live prices from Schwab
---------------------------------
If you have a Schwab account, you can get live prices for stocks, ETFs, US indexes and futures, plus
option chains. Once Schwab is connected, stock and index charts and the watchlist switch to Schwab by
themselves (and back to Yahoo if you disconnect). You need your own
free developer app at developer.schwab.com (product "Market Data Production", callback URL
https://127.0.0.1). Then, in a PowerShell window in this folder, run:

    powershell -ExecutionPolicy Bypass -File serve.ps1 -SetupSchwab

and enter your own App Key and Secret, then click "Connect Schwab" in Candlewick's bottom bar.
Your keys are stored encrypted for your Windows user only (in %LOCALAPPDATA%\Candlewick) and never
leave your computer except to talk to Schwab.

Optional: phone alerts
----------------------
Get a notification on your phone when a price alert (the bell tool) is crossed, on any chart, even when
Candlewick isn't open in your browser:
1. Install the free "ntfy" app on your phone (iPhone App Store or Google Play). No account needed.
2. In Candlewick: Chart settings (the gear) > Phone alerts > Set up > Turn on. It shows a private channel
   name made just for you.
3. In the ntfy app, tap + and subscribe to that name, then click "Send test" in Candlewick.
Alerts are checked every 20 seconds by your computer while Candlewick is running (the "Candlewick server"
window), so the computer has to be on. Only the symbol, alert price, last price and time are sent, through the
free ntfy.sh service. Keep the channel name to yourself; "New name" makes a fresh one.

Tips
----
- Start typing on the chart to search for a symbol (try AAPL, /ES, BTC); press Enter to open it.
- Scroll to zoom, drag to pan, drag the price axis to scale, right-click for more options.
- The Heatmap button shows the S&P 500, Nasdaq-100, Dow and Russell 2000; click a sector title to enlarge it.
- The Grids button shows several charts on one screen (up to 3 rows x 4 columns). The watchlist hides while the grid
  shows (the watchlist button at the top right opens it); click a chart to select it, then pick a symbol from it. "Single chart" goes back to one chart. Rest the pointer on Grids to see your saved
  views and to save the one on screen.

Disclaimer
----------
- Not financial advice. Candlewick only shows charts and prices; nothing in it is a recommendation to buy or
  sell anything. Trade at your own risk.
- Prices can be delayed, incomplete or wrong. They come from free sources, some of them unofficial (Yahoo
  Finance's chart data is not an official service and may change or stop working at any time). Exchange futures
  from Yahoo are about 10 minutes delayed. Always check prices with your broker before acting on them.
- Pricing only: Candlewick can't place trades or see balances. Schwab keys, if you add them, stay on your own
  computer.
- Not affiliated with, endorsed by or connected to Yahoo, Charles Schwab, Binance, Hyperliquid, ntfy, Financial
  Modeling Prep or the U.S. Treasury. Their names belong to their owners and are used only to say where data
  comes from.
- Provided "as is", without warranty of any kind. See LICENSE.txt (MIT License).
