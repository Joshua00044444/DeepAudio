/**
 * M3 NL 管道验证脚本
 * 测试：自然语言 → LLM/规则 → 搜索 → 播放决策
 *
 * Run: node layer4-cli/test-nl.mjs
 */

import { initDB, getDB, closeDB } from '../layer2-local-brain/state.js';
import { callLLM } from '../layer2-local-brain/deepseek.js';

async function main() {
  console.log('=== M3 NL Pipeline Test ===\n');

  // Init DB (required for context assembly)
  await initDB();

  const testInputs = [
    '来点适合下雨天写的代码的 Lo-Fi',
    '想听周杰伦的快歌',
    '早上好，给我来点有活力的',
  ];

  for (const input of testInputs) {
    console.log(`\n--- Input: "${input}" ---`);

    try {
      const { decision, mode, latency_ms } = await callLLM({ userInput: input });

      console.log(`  Mode:     ${mode}`);
      console.log(`  Latency:  ${latency_ms}ms`);
      console.log(`  Say:      "${decision.say}"`);
      console.log(`  Reason:   ${decision.reason}`);
      console.log(`  Songs:    ${decision.play.length}`);
      for (const s of decision.play.slice(0, 3)) {
        console.log(`    ▶ ${s.artist || '?'} - ${s.title || '?'} (id:${s.song_id})`);
      }
    } catch (e) {
      console.log(`  ✖ Error: ${e.message}`);
    }
  }

  closeDB();
  console.log('\n✅ NL Pipeline Test Complete!');
}

main().catch(e => { console.error('Fatal:', e); process.exit(1); });
