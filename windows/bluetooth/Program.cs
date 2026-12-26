/* Laptop Windows sebagai mouse dan keyboard Bluetooth untuk iPad (HID over GATT). Windows
 * membuka peran ini hanya lewat WinRT, jadi dikerjakan program kecil ini, yang dijalankan
 * src/win/bthid.c selama kendalinya dipakai. Satu baris teks tiap pesan:
 *
 *   masuk   peta HEX          bentuk laporannya, dari src/bthid_laporan.c; baris pertama
 *           NOMOR HEX         satu laporan
 *           (habis)           selesai
 *   keluar  menunggu          terlihat di pengaturan Bluetooth iPad
 *           hampir NAMA       terhubung, belum memakai mouse dan keyboardnya
 *           tersambung NAMA
 *           lupa NAMA         harus dilupakan di iPad lalu dipasangkan lagi
 *           gagal SEBAB       mati | tidak-ada | berhenti | ditolak; sesudahnya berhenti
 *
 * Berhenti dengan kode ULANGI: minta dijalankan lagi dengan --ulang satu lebih besar. Dengan
 * --cek hanya menjawab "ada ya" atau "ada tidak".
 *
 * Urutan layanan dan penjagaannya mengikuti IceScreenTouch (© 2026 Shin-plaster) dan
 * windows-ble-hid (© 2026 Abhishek Raj), keduanya MIT; lihat THIRD_PARTY_NOTICES.md. Ditulis
 * untuk C# 5 supaya bisa dibangun dengan csc.exe bawaan Windows (windows/build.sh).
 * SPDX-License-Identifier: MIT
 */
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Runtime.Versioning;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Radios;
using Windows.Foundation;
using Windows.Foundation.Metadata;

[assembly: AssemblyTitle("Tsunagu-Pad: Bluetooth mouse and keyboard for the iPad")]
[assembly: AssemblyProduct("Tsunagu-Pad")]
[assembly: TargetFramework(".NETFramework,Version=v4.7.2")]

sealed class Gagal : Exception
{
    public Gagal(string sebab) : base(sebab) { }
}

/* Perangkat yang pernah membaca layanan ini atau berlangganan laporannya. */
sealed class Perangkat
{
    public string Id, Nama = "";
    public BluetoothLEDevice Alat;
    public bool Dipasangkan, Diingat;
    public long Dibaca = Belum;     /* jam terakhir membaca layanan ini */
    public long Sejak = Belum;      /* tersambung tanpa memakai laporannya */
    public long Dicari = Belum;
    public int Kali;
    public const long Belum = long.MinValue / 2;

    public bool Tersambung
    {
        get { return Alat != null && Alat.ConnectionStatus == BluetoothConnectionStatus.Connected; }
    }
}

static class Program
{
    const int Ulangi = 3, MaksUlang = 2;
    const int Papan = 1, Mouse = 3, Jumlah = 4;
    const GattCharacteristicProperties Baca = GattCharacteristicProperties.Read, Kabari = GattCharacteristicProperties.Notify,
        Tulis = GattCharacteristicProperties.Write, TulisSaja = GattCharacteristicProperties.WriteWithoutResponse;

    static readonly Stopwatch jam = Stopwatch.StartNew();
    static readonly TextWriter keluar = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { NewLine = "\n", AutoFlush = true };
    static readonly AutoResetEvent bangun = new AutoResetEvent(false);
    static readonly Antrean antrean = new Antrean();
    static readonly GattLocalCharacteristic[] laporan = new GattLocalCharacteristic[Jumlah + 1];
    static readonly ConcurrentDictionary<string, long> pembaca = new ConcurrentDictionary<string, long>();
    static readonly Dictionary<string, Perangkat> dikenal = new Dictionary<string, Perangkat>();
    static GattServiceProvider hid, baterai;
    static Radio radio;
    static volatile string sasaran;         /* satu-satunya perangkat yang dikirimi laporan */
    static volatile bool selesai;
    static string terakhir, berkasIngat;
    static int ulang;
    static long siaranHilang;

    [MTAThread]
    static int Main(string[] arg)
    {
        for (int i = 0; i + 1 < arg.Length; i += 2)
        {
            if (arg[i] == "--ulang")
                int.TryParse(arg[i + 1], out ulang);
            else if (arg[i] == "--ingat")
                berkasIngat = arg[i + 1];
        }
        bool cek = arg.Length == 1 && arg[0] == "--cek";
        try
        {
            if (cek)
            {
                /* Layanan Bluetooth yang macet tidak boleh menahan yang bertanya. */
                Jaga(4000, "ada tidak");
                bool ada = Adaptor() != null;
                keluar.WriteLine(ada ? "ada ya" : "ada tidak");
                return ada ? 0 : 1;
            }
            return Jalan();
        }
        catch (Exception e)
        {
            Exception dalam = e is AggregateException && e.InnerException != null ? e.InnerException : e;
            keluar.WriteLine(cek ? "ada tidak" : "gagal " + (dalam is Gagal ? dalam.Message : "berhenti"));
            if (!(dalam is Gagal))
                Console.Error.WriteLine("Bluetooth: {0}: {1}", dalam.GetType().Name, dalam.Message);
            return 1;
        }
    }

    static int Jalan()
    {
        string baris = Console.In.ReadLine();
        if (baris == null || !baris.StartsWith("peta ", StringComparison.Ordinal))
            return 2;
        byte[] peta = Hex(baris.Substring(5));

        BluetoothAdapter adaptor = Adaptor();
        if (adaptor == null)
            throw new Gagal("tidak-ada");
        radio = Tunggu(adaptor.GetRadioAsync());
        if (radio != null)
        {
            if (radio.State != RadioState.On)
                throw new Gagal("mati");
            radio.StateChanged += delegate { bangun.Set(); };
        }
        Ingatan();
        Bangun(peta);

        Thread masuk = new Thread(Terima) { IsBackground = true };
        Thread kirim = new Thread(Kirim) { IsBackground = true };
        masuk.Start();
        kirim.Start();
        int kode = 0;
        try
        {
            while (!selesai && (kode = Periksa()) == 0)
                bangun.WaitOne(1000);
        }
        finally
        {
            /* Yang sudah masuk antrean, mis. tombol yang dilepas, masih dikirim. Apa pun yang
             * terjadi pada Bluetooth-nya, program ini tidak tertinggal. */
            Jaga(3000, null);
            antrean.Tutup();
            kirim.Join(1000);
            Tala.Lepas();
            try
            {
                hid.StopAdvertising();
            }
            catch (Exception)
            {
                /* Bluetooth-nya sudah mati */
            }
        }
        return kode;
    }

    /* Berhenti sendiri sesudah sekian milidetik, meski ada panggilan yang tidak kembali. */
    static void Jaga(int ms, string kata)
    {
        new Thread(delegate()
        {
            Thread.Sleep(ms);
            if (kata != null)
                keluar.WriteLine(kata);
            Process.GetCurrentProcess().Kill();
        }) { IsBackground = true }.Start();
    }

    /* ---------- masuk ---------- */

    static void Terima()
    {
        for (string baris; (baris = Console.In.ReadLine()) != null;)
        {
            int spasi = baris.IndexOf(' '), nomor;
            if (spasi < 0 || !int.TryParse(baris.Substring(0, spasi), out nomor))
                continue;
            byte[] isi = Hex(baris.Substring(spasi + 1));
            if (sasaran != null && isi.Length == Antrean.Panjang(nomor))
                antrean.Tambah(nomor, isi);
        }
        selesai = true;
        bangun.Set();
    }

    static byte[] Hex(string teks)
    {
        byte[] b = new byte[teks.Length / 2];
        for (int i = 0; i < b.Length; i++)
            b[i] = Convert.ToByte(teks.Substring(2 * i, 2), 16);
        return b;
    }

    /* ---------- layanan ---------- */

    static T Tunggu<T>(IAsyncOperation<T> kerja)
    {
        Task<T> t = kerja.AsTask();
        if (!t.Wait(8000))
            throw new TimeoutException();
        return t.Result;
    }

    /* null = Bluetooth-nya tidak ada atau tidak bisa menjadi mouse dan keyboard */
    static BluetoothAdapter Adaptor()
    {
        BluetoothAdapter a = Tunggu(BluetoothAdapter.GetDefaultAsync());
        return a != null && a.IsLowEnergySupported && a.IsPeripheralRoleSupported ? a : null;
    }

    static Guid Uuid(ushort nomor)
    {
        return BluetoothUuidHelper.FromShortId(nomor);
    }

    static void Pastikan(BluetoothError e)
    {
        switch (e)
        {
        case BluetoothError.Success:
            return;
        case BluetoothError.RadioNotAvailable:
            throw new Gagal("mati");
        case BluetoothError.NotSupported:
            throw new Gagal("tidak-ada");
        case BluetoothError.DisabledByPolicy:
        case BluetoothError.DisabledByUser:
        case BluetoothError.ConsentRequired:
            throw new Gagal("ditolak");
        default:
            Console.Error.WriteLine("Bluetooth: {0}", e);
            throw new Gagal("berhenti");
        }
    }

    /* Selain nama komputernya, semuanya hanya terbuka sesudah dipasangkan: membacanya membuat
     * iPad memulai pemasangan, dan perangkat lain di sekitar tidak bisa ikut membaca ketikan. */
    static void Bangun(byte[] peta)
    {
        try
        {
            GattServiceProviderResult b = Tunggu(GattServiceProvider.CreateAsync(Uuid(0x180F)));
            Pastikan(b.Error);
            baterai = b.ServiceProvider;
            Unsur(baterai, 0x2A19, Baca, false, new byte[] { 100 });
        }
        catch (Exception)
        {
            baterai = null;     /* Windows bisa memesan layanan ini; HID tidak memerlukannya */
        }

        GattServiceProviderResult r = Tunggu(GattServiceProvider.CreateAsync(Uuid(0x1812)));
        Pastikan(r.Error);
        hid = r.ServiceProvider;
        Jawab(Unsur(hid, 0x2A4A, Baca, true, null), new byte[] { 0x11, 0x01, 0x00, 0x03 });
        Unsur(hid, 0x2A4B, Baca, true, peta);
        Tulisan(Unsur(hid, 0x2A4C, TulisSaja, true, null));
        GattLocalCharacteristic mode = Unsur(hid, 0x2A4E, Baca | TulisSaja, true, null);
        Jawab(mode, new byte[] { 1 });
        Tulisan(mode);
        for (int i = Papan; i <= Jumlah; i++)
        {
            laporan[i] = Unsur(hid, 0x2A4D, Baca | Kabari, true, null);
            Jawab(laporan[i], new byte[Antrean.Panjang(i)]);
            laporan[i].SubscribedClientsChanged += delegate { bangun.Set(); };
            Rujukan(laporan[i], (byte)i, 1);
        }
        GattLocalCharacteristic lampu = Unsur(hid, 0x2A4D, Baca | Tulis | TulisSaja, true, null);
        Jawab(lampu, new byte[1]);
        Tulisan(lampu);
        Rujukan(lampu, Papan, 2);

        hid.AdvertisementStatusChanged += delegate { bangun.Set(); };
        hid.StartAdvertising(new GattServiceProviderAdvertisingParameters { IsConnectable = true, IsDiscoverable = true });
        siaranHilang = jam.ElapsedMilliseconds;
    }

    static GattLocalCharacteristic Unsur(GattServiceProvider layanan, ushort uuid, GattCharacteristicProperties sifat, bool sandi, byte[] tetap)
    {
        GattProtectionLevel jaga = sandi ? GattProtectionLevel.EncryptionRequired : GattProtectionLevel.Plain;
        GattLocalCharacteristicParameters p = new GattLocalCharacteristicParameters { CharacteristicProperties = sifat };
        if ((sifat & Baca) != 0)
            p.ReadProtectionLevel = jaga;
        /* Windows membuat sendiri tempat berlangganannya; penjagaannya ikut yang ini. */
        if ((sifat & (Tulis | TulisSaja | Kabari)) != 0)
            p.WriteProtectionLevel = jaga;
        if (tetap != null)
            p.StaticValue = tetap.AsBuffer();
        GattLocalCharacteristicResult r = Tunggu(layanan.Service.CreateCharacteristicAsync(Uuid(uuid), p));
        Pastikan(r.Error);
        return r.Characteristic;
    }

    static void Rujukan(GattLocalCharacteristic c, byte nomor, byte arah)
    {
        Pastikan(Tunggu(c.CreateDescriptorAsync(Uuid(0x2908), new GattLocalDescriptorParameters
        {
            StaticValue = new byte[] { nomor, arah }.AsBuffer(),
            ReadProtectionLevel = GattProtectionLevel.EncryptionRequired,
        })).Error);
    }

    static void Jawab(GattLocalCharacteristic c, byte[] nilai)
    {
        c.ReadRequested += async (s, a) =>
        {
            Deferral d = a.GetDeferral();
            try
            {
                pembaca[a.Session.DeviceId.Id] = jam.ElapsedMilliseconds;
                bangun.Set();
                GattReadRequest r = await a.GetRequestAsync();
                if (r != null)
                    r.RespondWithValue(nilai.AsBuffer());
            }
            catch (Exception)
            {
                /* perangkatnya sudah pergi */
            }
            finally
            {
                d.Complete();
            }
        };
    }

    /* Yang ditulis iPad (lampu Caps Lock, tidur, bangun) cukup diterima. */
    static void Tulisan(GattLocalCharacteristic c)
    {
        c.WriteRequested += async (s, a) =>
        {
            Deferral d = a.GetDeferral();
            try
            {
                GattWriteRequest r = await a.GetRequestAsync();
                if (r != null && r.Option == GattWriteOption.WriteWithResponse)
                    r.Respond();
            }
            catch (Exception)
            {
                /* perangkatnya sudah pergi */
            }
            finally
            {
                d.Complete();
            }
        };
    }

    /* ---------- perangkat ---------- */

    static void Lapor(string keadaan)
    {
        keadaan = keadaan.Replace('\n', ' ').Replace('\r', ' ');
        if (keadaan == terakhir)
            return;
        terakhir = keadaan;
        keluar.WriteLine(keadaan);
    }

    static Perangkat Milik(string id)
    {
        Perangkat p;
        if (!dikenal.TryGetValue(id, out p))
            dikenal[id] = p = new Perangkat { Id = id };
        return p;
    }

    static bool Berlangganan(string id)
    {
        return laporan[Mouse].SubscribedClients.Any(delegate(GattSubscribedClient c) { return c.Session.DeviceId.Id == id; });
    }

    /* Keadaan sekarang selalu dibaca ulang dari Windows, bukan ditebak dari urutan kabarnya:
     * tiap ada kabar dan tiap detik. 0 = teruskan. */
    static int Periksa()
    {
        long kini = jam.ElapsedMilliseconds;
        if (radio != null && radio.State != RadioState.On)
            throw new Gagal("mati");

        for (int i = Papan; i <= Jumlah; i++)
            foreach (GattSubscribedClient c in laporan[i].SubscribedClients)
                Milik(c.Session.DeviceId.Id);
        foreach (KeyValuePair<string, long> b in pembaca)
            Milik(b.Key).Dibaca = b.Value;
        foreach (Perangkat p in dikenal.Values)
            Kenali(p, kini);

        /* Perangkat yang belum dipasangkan tidak dikirimi apa pun, meski sudah berlangganan. */
        Perangkat pemakai = null;
        foreach (Perangkat p in dikenal.Values)
            if (p.Tersambung && p.Dipasangkan && Berlangganan(p.Id) && (pemakai == null || p.Id == sasaran))
                pemakai = p;
        if (sasaran != null && (pemakai == null || pemakai.Id != sasaran))
        {
            sasaran = null;
            antrean.Kosongkan();
            Tala.Lepas();
        }
        if (pemakai != null)
        {
            siaranHilang = kini;
            pemakai.Sejak = Perangkat.Belum;
            bool baru = sasaran == null;
            sasaran = pemakai.Id;
            Lapor("tersambung " + pemakai.Nama);
            if (baru)
            {
                Ingat(pemakai);
                Tala.Minta(pemakai.Id);
            }
            return 0;
        }

        /* Siarannya boleh berhenti sebentar, mis. sekali saat mulai. */
        GattServiceProviderAdvertisementStatus siaran = hid.AdvertisementStatus;
        if (siaran == GattServiceProviderAdvertisementStatus.Started ||
            siaran == GattServiceProviderAdvertisementStatus.StartedWithoutAllAdvertisementData)
            siaranHilang = kini;
        else if (kini - siaranHilang > 10000)
            throw new Gagal("berhenti");

        Perangkat tamu = null;
        foreach (Perangkat p in dikenal.Values)
        {
            if (!p.Tersambung)
                p.Sejak = Perangkat.Belum;
            else if (p.Sejak == Perangkat.Belum)
                p.Sejak = kini;
            if (p.Tersambung && (p.Diingat || kini - p.Dibaca < 20000) && (tamu == null || p.Dibaca > tamu.Dibaca))
                tamu = p;
        }
        if (tamu == null)
        {
            Lapor("menunggu");
            return 0;
        }
        /* iPad yang pernah memakainya bisa menyambung tanpa berlangganan lagi, sebab layanan ini
         * baru dibuat ulang. Layanan yang muncul selagi ia tersambung membuatnya membaca dari
         * awal; bila tidak juga, kuncinya yang lama harus dibuang. */
        if (tamu.Diingat && kini - Math.Max(tamu.Sejak, tamu.Dibaca) > 5000)
        {
            if (ulang < MaksUlang)
                return Ulangi;
            Lapor("lupa " + tamu.Nama);
            return 0;
        }
        Lapor("hampir " + tamu.Nama);
        return 0;
    }

    /* Nama dan pemasangannya bisa baru diketahui Windows beberapa detik kemudian. */
    static void Kenali(Perangkat p, long kini)
    {
        if (p.Alat != null && p.Nama != "" && p.Dipasangkan || kini - p.Dicari < (p.Kali < 10 ? 900 : 30000))
            return;
        p.Dicari = kini;
        p.Kali++;
        try
        {
            BluetoothLEDevice a = Tunggu(BluetoothLEDevice.FromIdAsync(p.Id));
            if (a == null)
                return;
            if (p.Alat != null)
                p.Alat.Dispose();
            p.Alat = a;
            a.ConnectionStatusChanged += delegate { bangun.Set(); };
            p.Nama = a.Name ?? "";
            p.Dipasangkan = a.DeviceInformation.Pairing.IsPaired;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("Bluetooth: {0}", e.GetType().Name);
        }
    }

    /* Perangkat yang pernah memakainya, supaya sesudah program ini dijalankan lagi ketahuan
     * bila ia menyambung tanpa berlangganan. */
    static void Ingatan()
    {
        try
        {
            if (berkasIngat != null && File.Exists(berkasIngat))
                foreach (string id in File.ReadAllLines(berkasIngat).Where(delegate(string b) { return b.Length > 0; }).Take(8))
                    dikenal[id] = new Perangkat { Id = id, Diingat = true };
        }
        catch (Exception)
        {
            /* hanya ingatan: tanpa itu kendalinya tetap jalan */
        }
    }

    static void Ingat(Perangkat p)
    {
        if (p.Diingat)
            return;
        p.Diingat = true;
        try
        {
            if (berkasIngat != null)
                File.WriteAllLines(berkasIngat, new[] { p.Id }.Concat(dikenal.Values
                    .Where(delegate(Perangkat x) { return x.Diingat && x != p; }).Select(delegate(Perangkat x) { return x.Id; })).Take(8));
        }
        catch (Exception)
        {
        }
    }

    /* ---------- kirim ---------- */

    static void Kirim()
    {
        for (Laporan l; (l = antrean.Ambil()) != null;)
        {
            /* Yang gagal bisa berisi tombol yang dilepas, jadi dicoba sekali lagi. */
            for (int i = 0; i < 2 && !Terkirim(l); i++)
                Thread.Sleep(20);
        }
    }

    static bool Terkirim(Laporan l)
    {
        string id = sasaran;
        try
        {
            GattSubscribedClient c = id == null ? null
                : laporan[l.Nomor].SubscribedClients.FirstOrDefault(delegate(GattSubscribedClient x) { return x.Session.DeviceId.Id == id; });
            if (c == null)
                return true;        /* tidak ada yang menerimanya */
            Task<GattClientNotificationResult> t = laporan[l.Nomor].NotifyValueAsync(l.Isi.AsBuffer(), c).AsTask();
            if (!t.Wait(2000))
                return true;        /* sambungannya sedang hilang; tidak dikirim dua kali */
            return t.Result.Status == GattCommunicationStatus.Success;
        }
        catch (Exception)
        {
            return false;
        }
    }
}

/* Sejak Windows 11, jarak antarpaket Bluetooth bisa diminta lebih rapat: pointer iPad
 * mengikuti sekitar tiga kali lebih cepat. Windows 10 tidak mengenal jenis-jenis ini, jadi
 * semuanya tertutup di sini dan hanya disentuh bila ada. */
static class Tala
{
    static object alat, permintaan;

    public static void Minta(string id)
    {
        if (!ApiInformation.IsMethodPresent("Windows.Devices.Bluetooth.BluetoothLEDevice", "RequestPreferredConnectionParameters"))
            return;
        try
        {
            Rapatkan(id);
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("Bluetooth: {0}", e.GetType().Name);
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Rapatkan(string id)
    {
        Task<BluetoothLEDevice> t = BluetoothLEDevice.FromIdAsync(id).AsTask();
        if (!t.Wait(3000) || t.Result == null)
            return;
        alat = t.Result;
        permintaan = t.Result.RequestPreferredConnectionParameters(BluetoothLEPreferredConnectionParameters.ThroughputOptimized);
    }

    public static void Lepas()
    {
        foreach (object x in new[] { permintaan, alat })
            if (x is IDisposable)
                ((IDisposable)x).Dispose();
        permintaan = alat = null;
    }
}
