/* Candlewick share version: the watchlists a new user starts with (only used on a first visit, before anything is
 * saved). make-share.ps1 copies this file into the share copy's js folder and loads it before app.js; the main app
 * doesn't have it, so it keeps its own defaults. Stocks: the owner's Stocks list plus the 10 most traded US stocks by
 * share volume on 2026-12-17 (NVDA, ANT, INTC, SPCX, SNDK, IREN, CIFR, CRWV, RIG, AAPL). */
window.CW_START_LISTS = {
  active: 'stocks',
  // Crypto symbols Binance doesn't trade, read from Yahoo.
  yahoo: [
    ['BOSON-USD', 'Boson Protocol'], ['CRO-USD', 'Cronos'], ['ELF-USD', 'aelf'], ['EWT-USD', 'Energy Web Token'],
    ['HTR-USD', 'Hathor'], ['KCS-USD', 'KuCoin Token'], ['MTV-USD', 'MultiVAC'], ['TEL-USD', 'Telcoin'],
  ],
  lists: [
    {
      id: 'crypto', name: 'Crypto', symbols: (
        'BTCUSDT ETHUSDT SOLUSDT XRPUSDT 1INCHUSDT AAVEUSDT ADAUSDT ALGOUSDT ANKRUSDT ARPAUSDT ATOMUSDT AUDIOUSDT ' +
        'AVAXUSDT AXSUSDT BANDUSDT BATUSDT BCHUSDT BNBUSDT BNTUSDT BOSON-USD BTTCUSDT CAKEUSDT CELRUSDT CHRUSDT ' +
        'CHZUSDT COMPUSDT COTIUSDT CRO-USD CRVUSDT CTSIUSDT DASHUSDT DGBUSDT DIAUSDT DODOUSDT DOGEUSDT DOTUSDT ' +
        'DUSKUSDT ELF-USD ENJUSDT ETCUSDT EWT-USD FETUSDT FILUSDT GRTUSDT HBARUSDT HIVEUSDT HOTUSDT HTR-USD ' +
        'IOSTUSDT IOTAUSDT KAVAUSDT KCS-USD KNCUSDT LINKUSDT LSKUSDT LTCUSDT LUNAUSDT MANAUSDT MINAUSDT MOVRUSDT ' +
        'MTLUSDT MTV-USD NEARUSDT NEOUSDT OGNUSDT ONEUSDT ONGUSDT ONTUSDT QTUMUSDT RLCUSDT ROSEUSDT RSRUSDT ' +
        'RVNUSDT SCUSDT SHIBUSDT STXUSDT SUSHIUSDT TEL-USD TFUELUSDT THETAUSDT TKOUSDT TRBUSDT TRXUSDT UMAUSDT ' +
        'UNIUSDT VETUSDT WINUSDT XLMUSDT XTZUSDT ZECUSDT ZILUSDT ZRXUSDT PORTALUSDT HYPEUSDT PEPEUSDT HAEDALUSDT ' +
        'SUIUSDT WLFIUSDT ENAUSDT MMTUSDT INITUSDT BLURUSDT TAOUSDT WLDUSDT').split(' '),
    },
    {
      id: 'stocks', name: 'Stocks', symbols: (
        'BMNR BTDR CAN CRWV HIVE IREN MRLN NBIS NVDA POET PONY QNT SPCX TSLA WULF AAOI SNDK ' +
        'ANT INTC CIFR RIG AAPL').split(' '),
    },
  ],
};
