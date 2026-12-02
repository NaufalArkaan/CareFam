// Data layanan ambulans khusus untuk MODE SIMULASI pembelajaran Emergency SOS.
// Dipisahkan sepenuhnya dari data fasilitas kesehatan nyata (services/hospitalService.ts).
// TIDAK menggunakan nomor telepon asli, alamat fiktif, jarak, koordinat, atau klaim ketersediaan nyata.

export interface DemoAmbulanceService {
  id: string;
  name: string;
  label: 'SIMULASI';
  category: string;
  description: string;
  demoCode: string;
}

export const DEMO_AMBULANCE_SERVICES: readonly DemoAmbulanceService[] = [
  {
    id: 'demo-amb-a',
    name: 'Ambulans Demo A',
    label: 'SIMULASI',
    category: 'Simulasi Layanan Gawat Darurat Umum',
    description:
      'Layanan contoh untuk simulasi antarmuka pemanggilan ambulans di dalam aplikasi. Tidak terhubung ke armada atau nomor darurat sungguhan.',
    demoCode: 'SIM-AMB-01',
  },
  {
    id: 'demo-amb-b',
    name: 'Ambulans Demo B',
    label: 'SIMULASI',
    category: 'Simulasi Pendampingan Medis Keluarga',
    description:
      'Layanan contoh untuk demonstrasi alur permintaan bantuan ambulans CareFam. Seluruh proses hanya berlangsung di dalam layar simulasi.',
    demoCode: 'SIM-AMB-02',
  },
  {
    id: 'demo-amb-c',
    name: 'Ambulans Demo C',
    label: 'SIMULASI',
    category: 'Simulasi Respon Cepat Lansia & Anak',
    description:
      'Layanan contoh untuk pengujian alur simulasi dan pemantauan Admin. Tidak mengirim panggilan, SMS, atau tim medis nyata.',
    demoCode: 'SIM-AMB-03',
  },
];
