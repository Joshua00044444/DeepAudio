import { describe, it, expect } from 'vitest';
import { escapePowerShellString } from '../layer2-local-brain/player.js';

describe('PowerShell 字符串转义（v3.10.5 顺序修复）', () => {
  it('反引号最先翻倍，再转义双引号与美元符', () => {
    expect(escapePowerShellString('a`b')).toBe('a``b');
    expect(escapePowerShellString('a"b')).toBe('a`"b');
    expect(escapePowerShellString('a$b')).toBe('a`$b');
    // 组合：先有反引号再有引号
    expect(escapePowerShellString('a`"b')).toBe('a```"b');
  });

  it('含双引号的 URL 不会闭合 PowerShell 字符串', () => {
    // 修复前：`" → ``" （字面反引号 + 未转义引号，字符串被提前闭合 → 注入）
    const out = escapePowerShellString('http://x/a"b');
    expect(out).toBe('http://x/a`"b');
    expect(out).not.toContain('``"');
  });

  it('注入样例被整体转为字面文本', () => {
    const payload = '"; Start-Sleep 999; "';
    const out = escapePowerShellString(payload);
    // 每个结构性字符都带转义前缀，无法提前闭合字符串
    expect(out).toBe('`"; Start-Sleep 999; `"');
    // 展开后的脚本里字符串数量不变（引号全部被转义）
    expect(out.split('"').length).toBe(payload.split('"').length);
  });
});
