/**
 * 二维码生成诊断脚本
 * 
 * 使用方法: node test-qr.js
 * 
 * 此脚本将直接调用NeteaseCloudMusicApi测试QR码生成，
 * 并输出详细的调试信息。
 */

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

console.log('╔══════════════════════════════════════╗');
console.log('║    DeepAudio QR Code Diagnostic Tool     ║');
console.log('╚══════════════════════════════════════╝\n');

try {
  // 1. 测试模块导入
  console.log('[Step 1] Testing module import...');
  const NCM = require('NeteaseCloudMusicApi');
  console.log('✓ NeteaseCloudMusicApi loaded successfully');
  console.log(`  Available functions: ${Object.keys(NCM).filter(k => k.includes('login_qr')).join(', ')}`);
  
  // 2. 获取QR Key
  console.log('\n[Step 2] Getting QR key...');
  const { login_qr_key, login_qr_create } = NCM;
  
  if (!login_qr_key || !login_qr_create) {
    throw new Error('login_qr_key or login_qr_create function not found in API');
  }
  
  const keyResult = await login_qr_key({});
  console.log(`✓ QR key response received`);
  console.log(`  Response code: ${keyResult?.body?.code}`);
  
  const unikey = keyResult?.body?.data?.unikey;
  if (!unikey) {
    throw new Error('unikey is empty! API response: ' + JSON.stringify(keyResult?.body).slice(0, 200));
  }
  
  console.log(`  UniKey: ${unikey.slice(0, 8)}...${unikey.slice(-4)}`);
  
  // 3. 生成二维码
  console.log('\n[Step 3] Generating QR code image...');
  const createResult = await login_qr_create({ 
    key: unikey, 
    qrimg: true 
  });
  
  console.log(`✓ QR create response received`);
  console.log(`  Response code: ${createResult?.body?.code}`);
  
  const qrImgData = createResult?.body?.data?.qrimg || createResult?.body?.data;
  
  if (!qrImgData) {
    throw new Error('qrimg data is empty! Full response: ' + JSON.stringify(createResult?.body).slice(0, 500));
  }
  
  console.log(`\n  ══════════════════════════════════`);
  console.log(`  ✓ QR CODE GENERATED SUCCESSFULLY!`);
  console.log(`  ══════════════════════════════════\n`);
  
  // 分析base64数据
  let base64Content = qrImgData;
  let hasDataPrefix = false;
  
  if (typeof qrImgData === 'string') {
    if (qrImgData.startsWith('data:')) {
      hasDataPrefix = true;
      base64Content = qrImgData.split(',')[1];
      console.log(`  [INFO] Data contains "data:" URI prefix`);
      console.log(`  [INFO] Prefix: ${qrImgData.split(',')[0].slice(0, 50)}...`);
      console.log(`  [INFO] Stripping prefix for frontend compatibility`);
    }
    
    console.log(`\n  Base64 Analysis:`);
    console.log(`  ── Total length: ${qrImgData.length} chars`);
    console.log(`  ── Pure base64 length: ${base64Content.length} chars`);
    console.log(`  ── Starts with: ${base64Content.slice(0, 30)}...`);
    console.log(`  ── Ends with: ...${base64Content.slice(-20)}`);
    
    // 尝试解码验证
    try {
      const decoded = Buffer.from(base64Content, 'base64');
      console.log(`  ── Decoded buffer size: ${decoded.length} bytes`);
      console.log(`  ── Valid PNG header: ${decoded[0]===0x89 && decoded[1]===0x50 && decoded[2]===0x4E && decoded[3]===0x47 ? 'YES' : 'NO'}`);
      
      if (decoded.length > 1000) { // 合理的PNG文件应该>1KB
        console.log(`\n  ✅ VALID QR CODE DATA (looks like a real image)`);
      } else {
        console.log(`\n  ⚠️  WARNING: Decoded size seems too small for a QR code image`);
      }
    } catch (decodeError) {
      console.log(`  ✗ Failed to decode as base64: ${decodeError.message}`);
    }
  } else {
    console.log(`  ⚠️  WARNING: qrimg data is not a string, type: ${typeof qrImgData}`);
  }
  
  console.log(`\n════════════════════════════════════════`);
  console.log(`DIAGNOSTIC COMPLETE - No errors detected!`);
  console.log(`════════════════════════════════════════\n`);
  console.log(`If you still can't see the QR code in the browser:`);
  console.log(`1. Check browser console (F12) for JavaScript errors`);
  console.log(`2. Check Network tab for /api/login-qr response`);
  console.log(`3. Try clearing browser cache and reload\n`);

} catch (error) {
  console.error('\n✗ ✗ ✗  DIAGNOSTIC FAILED  ✗ ✗ ✗\n');
  console.error('Error:', error.message);
  console.error('\nStack trace:');
  console.error(error.stack);
  
  console.log('\nPossible causes:');
  console.log('1. Network connectivity issue (cannot reach NetEase servers)');
  console.log('2. NeteaseCloudMusicApi package corrupted (try: npm install)');
  console.log('3. Node.js version incompatible (need >=20)');
  console.log('4. Firewall/Proxy blocking requests\n');
  
  process.exit(1);
}
