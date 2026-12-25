# Layanan desktop yang ada tetapi tidak pernah menjawab, misalnya gvfs yang macet.
#   python3 tool/layanan_diam.py NAMA_BUS…     mencetak "siap" sesudah nama-namanya dipegang
# SPDX-License-Identifier: MIT
import sys

from gi.repository import Gio, GLib

bus = Gio.bus_get_sync(Gio.BusType.SESSION)
bus.add_filter(lambda c, m, masuk: None if masuk and m.get_message_type() == Gio.DBusMessageType.METHOD_CALL else m)
for nama in sys.argv[1:]:
    bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'RequestName',
                  GLib.Variant('(su)', (nama, 4)), None, 0, 2000)
print('siap', flush=True)
GLib.MainLoop().run()
