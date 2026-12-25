/* Bluetooth Windows tiruan, untuk menguji windows/bluetooth/ tanpa radio dan tanpa iPad.
 * Isinya jenis-jenis WinRT yang dipakai program itu, dengan nama yang sama, jadi sumbernya
 * dibangun bersama berkas ini tanpa diubah:
 *
 *   csc.exe /out:tiruan.exe windows/bluetooth/*.cs tool/windows_tiruan.cs
 *
 * Dikendalikan uji lewat TCP ke port BLUETOOTH_TIRUAN; satu baris tiap perintah:
 *
 *   adaptor ya|tidak              radio nyala|mati              iklan jalan|berhenti
 *   perangkat ID PASANG SAMBUNG NAMA      0 atau 1; NAMA boleh kosong
 *   hilang ID                     Windows tidak mengenal perangkat itu
 *   langganan ID 0|1              semua laporan          baca ID       membaca keterangan HID
 *   gagal N                       N laporan berikutnya tidak sampai
 *   lambat MS                     lamanya tiap laporan
 *   mulai                         keadaan awalnya sudah lengkap
 *
 * dan mengabarkan: jalan ARGUMEN, iklan, peta HEX, laporan ID NOMOR HEX, dibaca HEX, tala ID,
 * lepas. SPDX-License-Identifier: MIT
 */
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Radios;
using Windows.Foundation;
using Windows.Storage.Streams;

static class Tiruan
{
    public static bool Ada, Iklan = true;
    public static int Gagal, Lambat;
    public static readonly Radio Radio = new Radio();
    public static readonly Dictionary<string, Data> Alat = new Dictionary<string, Data>();
    public static readonly List<GattServiceProvider> Layanan = new List<GattServiceProvider>();
    static StreamWriter tulis;

    public sealed class Data
    {
        public string Id, Nama;
        public bool Pasang, Sambung;
        public readonly List<BluetoothLEDevice> Dibuka = new List<BluetoothLEDevice>();
    }

    static Tiruan()
    {
        string port = Environment.GetEnvironmentVariable("BLUETOOTH_TIRUAN");
        if (string.IsNullOrEmpty(port))
            return;
        TcpClient t = new TcpClient("127.0.0.1", int.Parse(port)) { NoDelay = true };
        StreamReader baca = new StreamReader(t.GetStream());
        tulis = new StreamWriter(t.GetStream()) { NewLine = "\n", AutoFlush = true };
        Kabar("jalan " + string.Join(" ", Environment.GetCommandLineArgs().Skip(1).Select(delegate(string a) { return a.Contains(' ') || a.Contains('\\') || a.Contains('/') ? "BERKAS" : a; })));
        for (string b; (b = baca.ReadLine()) != null && b != "mulai";)
            Perintah(b);
        new Thread(delegate()
        {
            for (string b; (b = baca.ReadLine()) != null;)
                Perintah(b);
        }) { IsBackground = true }.Start();
    }

    public static void Kabar(string b)
    {
        lock (Alat)
            if (tulis != null)
                try { tulis.WriteLine(b); } catch (IOException) { }
    }

    public static string Hex(byte[] b)
    {
        return BitConverter.ToString(b).Replace("-", "").ToLowerInvariant();
    }

    static GattServiceProvider Hid
    {
        get { return Layanan.First(delegate(GattServiceProvider p) { return p.Uuid == BluetoothUuidHelper.FromShortId(0x1812); }); }
    }

    static void Perintah(string b)
    {
        string[] k = b.Split(new[] { ' ' }, 5);
        switch (k[0])
        {
        case "adaptor": Ada = k[1] == "ya"; break;
        case "radio": Radio.Ganti(k[1] == "nyala" ? RadioState.On : RadioState.Off); break;
        case "iklan":
            Iklan = k[1] == "jalan";
            foreach (GattServiceProvider p in Layanan)
                p.Segarkan();
            break;
        case "perangkat":
        {
            Data d;
            if (!Alat.TryGetValue(k[1], out d))
                Alat[k[1]] = d = new Data { Id = k[1] };
            bool ganti = d.Sambung != (k[3] == "1");
            d.Pasang = k[2] == "1";
            d.Sambung = k[3] == "1";
            d.Nama = k.Length > 4 ? k[4] : "";
            if (ganti)
                foreach (BluetoothLEDevice x in d.Dibuka.ToList())
                    x.Berubah();
            break;
        }
        case "hilang": Alat.Remove(k[1]); break;
        case "langganan":
            foreach (GattLocalCharacteristic c in Hid.Service.Unsur.Where(delegate(GattLocalCharacteristic c) { return (c.Sifat & GattCharacteristicProperties.Notify) != 0; }))
                c.Langgan(k[1], k[2] == "1");
            break;
        case "baca":
        {
            GattLocalCharacteristic c = Hid.Service.Unsur.First(delegate(GattLocalCharacteristic x) { return x.Uuid == BluetoothUuidHelper.FromShortId(0x2A4A); });
            c.Baca(k[1]).ContinueWith(delegate(Task<byte[]> t) { Kabar("dibaca " + Hex(t.Result)); });
            break;
        }
        case "gagal": Gagal = int.Parse(k[1]); break;
        case "lambat": Lambat = int.Parse(k[1]); break;
        }
    }
}

namespace Windows.Storage.Streams
{
    public interface IBuffer { byte[] Isi { get; } }
}

namespace System.Runtime.InteropServices.WindowsRuntime
{
    public static class PenyanggaTiruan
    {
        sealed class Penyangga : IBuffer { public byte[] Isi { get; set; } }
        public static IBuffer AsBuffer(this byte[] b) { return new Penyangga { Isi = (byte[])b.Clone() }; }
    }
}

namespace Windows.Foundation
{
    /* Kompilator bawaan Windows mengenal nama ini dan mengharuskannya berupa antarmuka. */
    public interface IAsyncOperation<T> { Task<T> Tugas { get; } }
    public sealed class Deferral { public void Complete() { } }

    static class Operasi
    {
        sealed class Isi<T> : IAsyncOperation<T> { public Task<T> Tugas { get; set; } }
        public static IAsyncOperation<T> Jadi<T>(T nilai, int ms = 0)
        {
            return new Isi<T> { Tugas = Task.Run(delegate() { if (ms > 0) Thread.Sleep(ms); return nilai; }) };
        }
    }
}

namespace System
{
    public static class OperasiTiruan
    {
        public static Task<T> AsTask<T>(this IAsyncOperation<T> o) { return o.Tugas; }
        public static TaskAwaiter<T> GetAwaiter<T>(this IAsyncOperation<T> o) { return o.Tugas.GetAwaiter(); }
    }
}

namespace Windows.Foundation.Metadata
{
    public static class ApiInformation
    {
        public static bool IsMethodPresent(string jenis, string nama) { return Environment.GetEnvironmentVariable("WINDOWS_TIRUAN") != "10"; }
    }
}

namespace Windows.Devices.Radios
{
    public enum RadioState { Unknown, On, Off, Disabled }
    public sealed class Radio
    {
        RadioState nilai = RadioState.On;
        public RadioState State { get { return nilai; } }
        public event Action<Radio, object> StateChanged;
        internal void Ganti(RadioState n)
        {
            nilai = n;
            if (StateChanged != null)
                StateChanged(this, null);
        }
    }
}

namespace Windows.Devices.Bluetooth
{
    public enum BluetoothError { Success, RadioNotAvailable, ResourceInUse, DeviceNotConnected, OtherError, DisabledByPolicy, NotSupported, DisabledByUser, ConsentRequired, TransportNotSupported }
    public enum BluetoothConnectionStatus { Disconnected, Connected }

    public static class BluetoothUuidHelper
    {
        public static Guid FromShortId(uint n) { return new Guid(string.Format("{0:x8}-0000-1000-8000-00805f9b34fb", n)); }
    }

    public sealed class BluetoothAdapter
    {
        public bool IsLowEnergySupported { get { return true; } }
        public bool IsPeripheralRoleSupported { get { return true; } }
        public static IAsyncOperation<BluetoothAdapter> GetDefaultAsync() { return Operasi.Jadi<BluetoothAdapter>(Tiruan.Ada ? new BluetoothAdapter() : null); }
        public IAsyncOperation<Radio> GetRadioAsync() { return Operasi.Jadi<Radio>(Tiruan.Radio); }
    }

    public sealed class Pemasangan { public bool IsPaired { get; internal set; } }
    public sealed class Keterangan { public Pemasangan Pairing { get; internal set; } }

    public sealed class BluetoothLEDevice : IDisposable
    {
        internal Tiruan.Data Data;
        bool dibuang;
        public string DeviceId { get { return Data.Id; } }
        public string Name { get; private set; }
        public Keterangan DeviceInformation { get; private set; }
        public BluetoothConnectionStatus ConnectionStatus
        {
            get
            {
                if (dibuang)
                    throw new ObjectDisposedException("BluetoothLEDevice");
                return Data.Sambung ? BluetoothConnectionStatus.Connected : BluetoothConnectionStatus.Disconnected;
            }
        }
        public event Action<BluetoothLEDevice, object> ConnectionStatusChanged;
        /* Nama dan pemasangannya potret saat dibuka, seperti di Windows. */
        public static IAsyncOperation<BluetoothLEDevice> FromIdAsync(string id)
        {
            Tiruan.Data d;
            if (!Tiruan.Alat.TryGetValue(id, out d))
                return Operasi.Jadi<BluetoothLEDevice>(null);
            BluetoothLEDevice a = new BluetoothLEDevice { Data = d, Name = d.Nama, DeviceInformation = new Keterangan { Pairing = new Pemasangan { IsPaired = d.Pasang } } };
            lock (d.Dibuka)
                d.Dibuka.Add(a);
            return Operasi.Jadi<BluetoothLEDevice>(a, 5);
        }
        internal void Berubah()
        {
            if (ConnectionStatusChanged != null)
                ConnectionStatusChanged(this, null);
        }
        public BluetoothLEPreferredConnectionParametersRequest RequestPreferredConnectionParameters(BluetoothLEPreferredConnectionParameters p)
        {
            Tiruan.Kabar("tala " + Data.Id);
            return new BluetoothLEPreferredConnectionParametersRequest();
        }
        public void Dispose()
        {
            dibuang = true;
            lock (Data.Dibuka)
                Data.Dibuka.Remove(this);
        }
    }

    public sealed class BluetoothLEPreferredConnectionParameters
    {
        public static BluetoothLEPreferredConnectionParameters ThroughputOptimized { get { return new BluetoothLEPreferredConnectionParameters(); } }
    }
    public sealed class BluetoothLEPreferredConnectionParametersRequest : IDisposable
    {
        public void Dispose() { Tiruan.Kabar("lepas"); }
    }
}

namespace Windows.Devices.Bluetooth.GenericAttributeProfile
{
    [Flags]
    public enum GattCharacteristicProperties { None = 0, Read = 2, WriteWithoutResponse = 4, Write = 8, Notify = 16 }
    public enum GattProtectionLevel { Plain, AuthenticationRequired, EncryptionRequired, EncryptionAndAuthenticationRequired }
    public enum GattCommunicationStatus { Success, Unreachable, ProtocolError, AccessDenied }
    public enum GattWriteOption { WriteWithResponse, WriteWithoutResponse }
    public enum GattServiceProviderAdvertisementStatus { Created, Stopped, Started, Aborted, StartedWithoutAllAdvertisementData }

    public sealed class GattServiceProviderAdvertisingParameters { public bool IsConnectable { get; set; } public bool IsDiscoverable { get; set; } }
    public sealed class GattServiceProviderResult { public BluetoothError Error { get; internal set; } public GattServiceProvider ServiceProvider { get; internal set; } }

    public sealed class GattServiceProvider
    {
        internal Guid Uuid;
        bool mulai;
        public GattLocalService Service { get; private set; }
        public event Action<GattServiceProvider, object> AdvertisementStatusChanged;
        public GattServiceProviderAdvertisementStatus AdvertisementStatus { get; private set; }
        public static IAsyncOperation<GattServiceProviderResult> CreateAsync(Guid uuid)
        {
            GattServiceProvider p = new GattServiceProvider { Uuid = uuid, Service = new GattLocalService() };
            Tiruan.Layanan.Add(p);
            return Operasi.Jadi<GattServiceProviderResult>(new GattServiceProviderResult { ServiceProvider = p });
        }
        internal void Segarkan()
        {
            if (!mulai)
                return;
            AdvertisementStatus = Tiruan.Iklan ? GattServiceProviderAdvertisementStatus.Started : GattServiceProviderAdvertisementStatus.Aborted;
            if (AdvertisementStatusChanged != null)
                AdvertisementStatusChanged(this, null);
        }
        public void StartAdvertising(GattServiceProviderAdvertisingParameters p)
        {
            mulai = true;
            AdvertisementStatus = GattServiceProviderAdvertisementStatus.Aborted;     /* sekali saat mulai, seperti di Windows */
            Task.Delay(80).ContinueWith(delegate { Segarkan(); });
            if (p.IsConnectable && p.IsDiscoverable && Service.Lengkap())
                Tiruan.Kabar("iklan");
        }
        public void StopAdvertising() { mulai = false; Tiruan.Kabar("berhenti"); }
    }

    public sealed class GattLocalService
    {
        internal readonly List<GattLocalCharacteristic> Unsur = new List<GattLocalCharacteristic>();
        public IAsyncOperation<GattLocalCharacteristicResult> CreateCharacteristicAsync(Guid uuid, GattLocalCharacteristicParameters p)
        {
            GattLocalCharacteristic c = new GattLocalCharacteristic { Uuid = uuid, Sifat = p.CharacteristicProperties, Parameter = p };
            Unsur.Add(c);
            return Operasi.Jadi<GattLocalCharacteristicResult>(new GattLocalCharacteristicResult { Characteristic = c });
        }
        /* Yang harus benar supaya iPad mau memakainya: petanya terkirim apa adanya, dan tiap
         * laporan bersandi serta punya rujukannya sendiri. */
        internal bool Lengkap()
        {
            foreach (GattLocalCharacteristic c in Unsur)
            {
                if (c.Uuid == BluetoothUuidHelper.FromShortId(0x2A4B))
                    Tiruan.Kabar("peta " + Tiruan.Hex(c.Parameter.StaticValue.Isi));
                if (c.Uuid == BluetoothUuidHelper.FromShortId(0x2A4D) && c.Parameter.ReadProtectionLevel == GattProtectionLevel.EncryptionRequired &&
                    c.Parameter.WriteProtectionLevel == GattProtectionLevel.EncryptionRequired && c.Rujukan != null)
                    Tiruan.Kabar("rujukan " + Tiruan.Hex(c.Rujukan));
            }
            return true;
        }
    }

    public sealed class GattLocalCharacteristicParameters
    {
        public GattCharacteristicProperties CharacteristicProperties { get; set; }
        public GattProtectionLevel ReadProtectionLevel { get; set; }
        public GattProtectionLevel WriteProtectionLevel { get; set; }
        public IBuffer StaticValue { get; set; }
    }
    public sealed class GattLocalDescriptorParameters { public IBuffer StaticValue { get; set; } public GattProtectionLevel ReadProtectionLevel { get; set; } }
    public sealed class GattLocalCharacteristicResult { public BluetoothError Error { get; internal set; } public GattLocalCharacteristic Characteristic { get; internal set; } }
    public sealed class GattLocalDescriptorResult { public BluetoothError Error { get; internal set; } }

    public sealed class BluetoothDeviceId { public string Id { get; internal set; } }
    public sealed class GattSession { public BluetoothDeviceId DeviceId { get; internal set; } }
    public sealed class GattSubscribedClient { public GattSession Session { get; internal set; } }
    public sealed class GattClientNotificationResult { public GattCommunicationStatus Status { get; internal set; } }

    public sealed class GattReadRequest { internal byte[] Jawaban; public void RespondWithValue(IBuffer b) { Jawaban = b.Isi; } }
    public sealed class GattWriteRequest { public GattWriteOption Option { get; internal set; } public void Respond() { } }
    public sealed class GattReadRequestedEventArgs
    {
        internal GattReadRequest Permintaan = new GattReadRequest();
        public GattSession Session { get; internal set; }
        public Deferral GetDeferral() { return new Deferral(); }
        public IAsyncOperation<GattReadRequest> GetRequestAsync() { return Operasi.Jadi<GattReadRequest>(Permintaan); }
    }
    public sealed class GattWriteRequestedEventArgs
    {
        public Deferral GetDeferral() { return new Deferral(); }
        public IAsyncOperation<GattWriteRequest> GetRequestAsync() { return Operasi.Jadi<GattWriteRequest>(new GattWriteRequest()); }
    }

    public sealed class GattLocalCharacteristic
    {
        internal Guid Uuid;
        internal GattCharacteristicProperties Sifat;
        internal GattLocalCharacteristicParameters Parameter;
        internal byte[] Rujukan;
        GattSubscribedClient[] pelanggan = new GattSubscribedClient[0];
        public IReadOnlyList<GattSubscribedClient> SubscribedClients { get { return pelanggan; } }
        public event Action<GattLocalCharacteristic, object> SubscribedClientsChanged;
        public event Action<GattLocalCharacteristic, GattReadRequestedEventArgs> ReadRequested;
        public event Action<GattLocalCharacteristic, GattWriteRequestedEventArgs> WriteRequested;

        public IAsyncOperation<GattLocalDescriptorResult> CreateDescriptorAsync(Guid uuid, GattLocalDescriptorParameters p)
        {
            Rujukan = p.StaticValue.Isi;
            return Operasi.Jadi<GattLocalDescriptorResult>(new GattLocalDescriptorResult());
        }
        internal void Langgan(string id, bool ya)
        {
            pelanggan = pelanggan.Where(delegate(GattSubscribedClient c) { return c.Session.DeviceId.Id != id; }).ToArray();
            if (ya)
                pelanggan = pelanggan.Concat(new[] { new GattSubscribedClient { Session = new GattSession { DeviceId = new BluetoothDeviceId { Id = id } } } }).ToArray();
            if (SubscribedClientsChanged != null)
                SubscribedClientsChanged(this, null);
        }
        internal async Task<byte[]> Baca(string id)
        {
            GattReadRequestedEventArgs a = new GattReadRequestedEventArgs { Session = new GattSession { DeviceId = new BluetoothDeviceId { Id = id } } };
            ReadRequested(this, a);
            for (int i = 0; i < 100 && a.Permintaan.Jawaban == null; i++)
                await Task.Delay(10);
            if (WriteRequested != null)
                WriteRequested(this, new GattWriteRequestedEventArgs());
            return a.Permintaan.Jawaban ?? new byte[0];
        }
        public IAsyncOperation<GattClientNotificationResult> NotifyValueAsync(IBuffer b, GattSubscribedClient c)
        {
            GattCommunicationStatus hasil = GattCommunicationStatus.Success;
            if (Tiruan.Gagal > 0)
            {
                Tiruan.Gagal--;
                hasil = GattCommunicationStatus.Unreachable;
            }
            else
            {
                Tiruan.Kabar("laporan " + c.Session.DeviceId.Id + " " + Rujukan[0] + " " + Tiruan.Hex(b.Isi));
            }
            return Operasi.Jadi<GattClientNotificationResult>(new GattClientNotificationResult { Status = hasil }, Tiruan.Lambat);
        }
    }
}
