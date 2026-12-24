const fs=require('fs');
const c=fs.readFileSync('docs/development/DEVELOPMENT.md','utf-8');
const cliCount=(c.match(/CLI/g)||[]).length;
const dualCount=(c.match(/双模式/g)||[]).length;
const webLoginCLI=(c.match(/Puppeteer网页登录/g)||[]).length;
const puppeteer=(c.match(/puppeteer|Puppeteer/gi)||[]).length;
console.log('CLI提及:'+cliCount+'次, 双模式提及:'+dualCount+'次, CLI Puppeteer:'+webLoginCLI+'次, Puppeteer总计:'+puppeteer+'次');
