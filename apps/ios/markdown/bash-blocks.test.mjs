import assert from 'node:assert/strict';
import test from 'node:test';
import { bashBlockSources } from '../../../src/lib/chat-bash-blocks.mjs';

test('review uses the closed Bash source including its trailing bytes', () => {
  const script = "printf '🦊\\n'  \r\n\r\n";
  assert.deepEqual(bashBlockSources('prose\r\n```bash\r\n' + script + '```'), [script]);
});

test('language, closure and block order decide eligibility', () => {
  const source = '~~~json\n{}\n~~~\n```BASH\necho a\n```\n```bash\necho b';
  assert.deepEqual(bashBlockSources(source), [null, 'echo a\n', null]);
  for (const block of ['````bash\necho a\n```', '```bash\necho a\n```sh', '```bash\n  \n```']) {
    assert.deepEqual(bashBlockSources(block), [null]);
  }
});
