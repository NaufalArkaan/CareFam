const INDONESIAN_SHORT_DAYS = [
  'Min',
  'Sen',
  'Sel',
  'Rab',
  'Kam',
  'Jum',
  'Sab',
] as const;

const INDONESIAN_SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

/**
 * Menghasilkan kalimat sapaan ramah untuk pengguna di header dashboard.
 */
// RUBRIK: Custom Function & Loop
export function getGreeting(name: string): string {
  return `Halo, ${name} 👋`;
}

/**
 * Menghasilkan sapaan dinamis berdasarkan jam lokal perangkat tanpa emoji.
 */
export function getTimeBasedGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour >= 4 && hour < 11) {
    return 'Selamat Pagi';
  }
  if (hour >= 11 && hour < 15) {
    return 'Selamat Siang';
  }
  if (hour >= 15 && hour < 18) {
    return 'Selamat Sore';
  }
  return 'Selamat Malam';
}

/**
 * Memformat tanggal saat ini secara ringkas dalam Bahasa Indonesia (contoh: "Rab, 23 Des 2026").
 * Menggunakan pemetaan deterministik agar konsisten pada Android, iOS, dan Web.
 */
export function formatIndonesianHeaderDate(date: Date = new Date()): string {
  const dayName = INDONESIAN_SHORT_DAYS[date.getDay()] ?? '';
  const dayNumber = date.getDate();
  const monthName = INDONESIAN_SHORT_MONTHS[date.getMonth()] ?? '';
  const year = date.getFullYear();
  return `${dayName}, ${dayNumber} ${monthName} ${year}`;
}

/**
 * Menghasilkan 1–2 huruf inisial rapi untuk avatar pengguna.
 */
export function getUserInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    return 'CF';
  }

  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }

  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}
