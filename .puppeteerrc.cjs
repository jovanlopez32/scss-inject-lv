/**
 * main.js launches the system browser via `channel` ('chrome' or 'msedge').
 * Skip Puppeteer's bundled Chrome download so `npm install` does not fail
 * on a partial cache (folder present, chrome.exe missing).
 *
 * @type {import("puppeteer").Configuration}
 */
module.exports = {
    skipDownload: true,
};
