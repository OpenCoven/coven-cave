/**
 * The Coven crown, traced from `assets/brand/cave-icon.png`. Decoration only:
 * it takes the text color, carries no name, and never catches the pointer.
 */
export function CovenMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 185.1" fill="currentColor" fillRule="evenodd" className={className} aria-hidden focusable="false">
      <path d="M100 0C109.2 34.1 128.2 65.2 148.8 93.4C164 81.3 181.2 70.9 200 65.8C200.2 110.6 188.7 150 159.4 185.1L128 185.1C129.1 173.4 136.7 161.4 148.8 158.6C169.8 152.5 178.3 118.5 180.6 99.2C147.6 114.1 123 148.4 122.5 185.1L77.5 185.1C77 148.4 52.4 114.1 19.4 99.2C21.7 118.5 30.2 152.5 51.2 158.6C63.3 161.4 70.9 173.4 72 185.1L40.6 185.1C11.3 150-.2 110.6 0 65.8C18.8 70.9 36 81.3 51.2 93.4C71.8 65.2 90.8 34.1 100 0ZM100 59.2C107.1 77.9 118.2 94.8 130.1 110.9C115.8 125.6 105.8 143.5 100 163.1C94.2 143.5 84.2 125.6 69.9 110.9C81.8 94.8 92.9 77.9 100 59.2Z" />
    </svg>
  );
}
