import { expect, it } from 'vitest'
import { detectLanguage } from './utils'

it('ignores Blossom references when detecting the language of a note', () => {
  const uri = `blossom:${'a'.repeat(64)}.png`
  expect(detectLanguage(uri)).toBeNull()
  expect(detectLanguage(`${uri} 你好`)).toBe('zh')
})
