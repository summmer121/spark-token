/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { describe, expect, test } from 'vitest'

import {
  formatJsonForTextarea,
  normalizeJsonString,
  validateJsonString,
} from '../utils'

/**
 * The settings payload omits keys that were never set, so these helpers receive
 * undefined in practice. They used to call trim() directly, which crashed the
 * billing pricing page when an optional option was missing.
 */
describe('settings JSON helpers', () => {
  test('normalizeJsonString treats a missing option as empty', () => {
    expect(normalizeJsonString(undefined)).toBe('')
    expect(normalizeJsonString(null)).toBe('')
    expect(normalizeJsonString('')).toBe('')
    expect(normalizeJsonString('   ')).toBe('')
  })

  test('normalizeJsonString still normalises real JSON', () => {
    expect(normalizeJsonString('{ "a" : 1 }')).toBe('{"a":1}')
    expect(normalizeJsonString('not json')).toBe('not json')
  })

  test('formatJsonForTextarea treats a missing option as empty', () => {
    expect(formatJsonForTextarea(undefined)).toBe('')
    expect(formatJsonForTextarea(null)).toBe('')
    expect(formatJsonForTextarea('')).toBe('')
  })

  test('formatJsonForTextarea pretty prints real JSON', () => {
    expect(formatJsonForTextarea('{"a":1}')).toBe('{\n  "a": 1\n}')
  })

  test('validateJsonString accepts a missing value when empty is allowed', () => {
    expect(validateJsonString(undefined).valid).toBe(true)
    expect(validateJsonString(null).valid).toBe(true)
  })

  test('validateJsonString rejects a missing value when required', () => {
    const result = validateJsonString(undefined, { allowEmpty: false })
    expect(result.valid).toBe(false)
    expect(result.message).toBeTruthy()
  })
})
