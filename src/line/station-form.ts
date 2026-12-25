import { formSourceOf, platformFormOf, type PlatformForm } from './metro-forms.ts'
import type { CardFact } from './station-facts.ts'

// 每座站的站台形式，车站卡只从这一处取。不由开门侧推：十几座站不成立。

export interface FormFact extends Pick<CardFact, 'level' | 'source' | 'checked' | 'note'> { readonly form: PlatformForm }

/** metro-forms.json 照逐站资料归类，这是那批资料的查阅日期 */
const CHECKED = '2026-12-24'

export function formOf(station: string): FormFact {
  const { form, level, source, note } = platformFormOf(station)
  if (form === 'unknown' || source === null) return { form: 'unknown', level: 'unknown', source: null, checked: null, note: '没有逐站资料' }
  const { title, publisher, url, date, scope } = formSourceOf(source)
  return { form, level, checked: CHECKED, note: note ?? null, source: { title, publisher, url, caveat: scope, published: date } }
}
