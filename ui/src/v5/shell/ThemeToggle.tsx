import { useTheme } from '../lib/theme'
import { Icon } from './Icon'

export function ThemeToggle() {
  const [theme, setTheme] = useTheme()
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
  return (
    <button className="theme-btn" type="button" aria-label={label} title={label} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  )
}
