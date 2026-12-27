const paths = {
  close: 'M5 5l14 14M19 5 5 19',
  chevron: 'm9 5 7 7-7 7',
  concert: 'M8 17V6l12-3v11M8 9l12-3M8 17.5a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0M20 14.5a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0',
  comedy: 'M19 5a5 5 0 1 1-7 7 5 5 0 0 1 7-7ZM11 10 3 19l2 2 10-7M13 5l6 6',
  sports: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2v20M5 5Q12 12 5 19M19 5Q12 12 19 19',
  theatre: 'M3 4c5 2 13 2 18 0v7q0 7-9 10-9-3-9-10ZM7 10h2m6 0h2M9 14q3 4 6 0',
  sort: 'M3 6h18M3 12h12M3 18h6',
  flip: 'M4 11a8 8 0 1 1 2 6M4 5v6h6',
  list: 'M3 6h2m4 0h12M3 12h2m4 0h12M3 18h2m4 0h12',
  cube: 'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5M12 12v10',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  search: 'M21 21l-5-5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7.5 3v4m9-4v4M3 10h18',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  heart: 'M12 21 3.7 13C-2 6 6 0 11 5.4L12 6.5l1-1.1C18 0 26 6 20.3 13Z',
  ticket: 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM15 5v2m0 4v2m0 4v2',
  forward: 'M4 12h16m-7-7 7 7-7 7',
  back: 'M20 12H4m7-7-7 7 7 7',
  bolt: 'M14 2 4 14h7l-1 8 10-12h-7Z',
  pause: 'M8 5v14m8-14v14',
  play: 'M6 4v16l13-8Z',
  arrow: 'M5 19 19 5M6 5h13v13',
  down: 'm6 9 6 6 6-6',
}
export default function Icon({ name, size = 18, fill = false }: {
  name: keyof typeof paths
  size?: number
  fill?: boolean
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={name === 'pause' ? 3 : 1.9}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}
