// Device preferences (dark mode, language) kept in localStorage. Numbers follow the language.
export type Theme = 'light' | 'dark'
export type Lang = 'ar' | 'en'
export const getTheme = (): Theme => (localStorage.getItem('vert-theme') === 'dark' ? 'dark' : 'light')
export const getLang = (): Lang => (localStorage.getItem('vert-lang') === 'en' ? 'en' : 'ar')
export const applyTheme = (t: Theme = getTheme()) => {
  document.documentElement.dataset.theme = t
}
export const applyLang = (l: Lang = getLang()) => {
  document.documentElement.lang = l
  document.documentElement.dir = l === 'en' ? 'ltr' : 'rtl'
}
export const setTheme = (t: Theme) => {
  localStorage.setItem('vert-theme', t)
  applyTheme(t)
}
export const setLang = (l: Lang) => {
  localStorage.setItem('vert-lang', l)
  applyLang(l)
}
export const numLocale = () => (getLang() === 'en' ? 'en-US' : 'ar-EG')
