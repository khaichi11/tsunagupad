/* Laporan mouse dan keyboard yang menunggu dikirim. Radio Bluetooth hanya sempat sekali
 * tiap belasan milidetik, sedangkan mouse bergerak lebih sering, jadi gerakan yang
 * menumpuk digabung. Tombol dan jari yang turun atau naik selalu dikirim sendiri-sendiri,
 * berurutan, di tempatnya. SPDX-License-Identifier: MIT
 */
using System;
using System.Collections.Generic;
using System.Threading;

sealed class Laporan
{
    public int Nomor;
    public byte[] Isi;
    public bool Gerak;      /* tombol dan jarinya sama dengan laporan sebelumnya */
}

sealed class Antrean
{
    /* Nomor dan bentuk laporannya: src/bthid_laporan.c. */
    const int Mouse = 3, Sentuh = 4;
    static readonly int[] Ukuran = { 0, 8, 2, 7, 13 };
    static readonly int[] Jari = { 0, 1, 6, 7, 12 };    /* menyentuh dan nomor tiap jari, lalu jumlahnya */

    readonly Queue<Laporan> isi = new Queue<Laporan>();
    readonly byte[][] lalu = { null, null, null, new byte[7], new byte[13] };
    Laporan ekor;           /* yang terakhir masuk, selama belum diambil */
    bool tutup;

    public static int Panjang(int nomor)
    {
        return nomor > 0 && nomor < Ukuran.Length ? Ukuran[nomor] : -1;
    }

    public void Tambah(int nomor, byte[] data)
    {
        lock (isi)
        {
            bool gerak = false;
            if (nomor == Mouse)
                gerak = data[0] == lalu[Mouse][0];
            else if (nomor == Sentuh)
                gerak = Array.TrueForAll(Jari, delegate(int i) { return data[i] == lalu[Sentuh][i]; });
            lalu[nomor] = data;
            if (gerak && ekor != null && ekor.Gerak && ekor.Nomor == nomor && Gabung(ekor, data))
                return;
            ekor = new Laporan { Nomor = nomor, Isi = (byte[])data.Clone(), Gerak = gerak };
            isi.Enqueue(ekor);
            Monitor.Pulse(isi);
        }
    }

    /* null = sudah ditutup dan habis */
    public Laporan Ambil()
    {
        lock (isi)
        {
            while (isi.Count == 0)
            {
                if (tutup)
                    return null;
                Monitor.Wait(isi);
            }
            Laporan l = isi.Dequeue();
            if (l == ekor)
                ekor = null;
            return l;
        }
    }

    public void Kosongkan()
    {
        lock (isi)
        {
            isi.Clear();
            ekor = null;
        }
    }

    public void Tutup()
    {
        lock (isi)
        {
            tutup = true;
            Monitor.PulseAll(isi);
        }
    }

    /* FALSE bila jumlahnya tidak muat lagi. */
    static bool Gabung(Laporan ke, byte[] data)
    {
        if (ke.Nomor == Sentuh)
        {
            Array.Copy(data, ke.Isi, data.Length);
            return true;
        }
        int x = Dua(ke.Isi, 1) + Dua(data, 1), y = Dua(ke.Isi, 3) + Dua(data, 3);
        int roda = (sbyte)ke.Isi[5] + (sbyte)data[5], samping = (sbyte)ke.Isi[6] + (sbyte)data[6];
        if (Math.Abs(x) > 32767 || Math.Abs(y) > 32767 || Math.Abs(roda) > 127 || Math.Abs(samping) > 127)
            return false;
        byte[] jadi = { data[0], (byte)x, (byte)(x >> 8), (byte)y, (byte)(y >> 8), (byte)roda, (byte)samping };
        Array.Copy(jadi, ke.Isi, jadi.Length);
        return true;
    }

    static int Dua(byte[] d, int i)
    {
        return (short)(d[i] | d[i + 1] << 8);
    }
}
