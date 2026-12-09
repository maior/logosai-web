// 운영 화면(Auto Reports · System Monitor) 전용 글꼴 — 한글과 영문이 같은 골격이고 숫자는 고정폭.
import { IBM_Plex_Sans_KR, IBM_Plex_Mono } from 'next/font/google';

export const opsSans = IBM_Plex_Sans_KR({
  weight: ['400', '500', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--ops-sans',
});
export const opsMono = IBM_Plex_Mono({
  weight: ['400', '500', '600'], subsets: ['latin'], display: 'swap', variable: '--ops-mono',
});
export const opsFontClass = `${opsSans.variable} ${opsMono.variable}`;
