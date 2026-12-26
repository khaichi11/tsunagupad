# Contributing

Thanks for helping. Three things are especially useful:

1. **Device reports.** Tell us what happens with a real iPad, Android phone, Jetson, or
   Windows Bluetooth radio, also when it simply works.
2. **Bug reports** with the steps, the log, and the output of `tsunagupad probe`.
3. **Pull requests**, small and about one thing.

## Build and run

```bash
./install.sh                 # Ubuntu: packages, build, install into ~/.local
make                         # only build, into build/
build/tsunagupad share --help
```

For Windows see [Build for Windows yourself](docs/GUIDE.md#build-for-windows-yourself).

## Tests

The tests run the real program against simulated devices and leave your own desktop,
settings, and Bluetooth alone. You need Node.js 22 or newer and Google Chrome.

```bash
dbus-run-session -- node tool/uji_berkas.mjs build/tsunagupad    # file transfers
dbus-run-session -- node tool/uji_panel.mjs build/tsunagupad     # the GNOME panel
dbus-run-session -- node tool/uji_ipad.mjs build/tsunagupad      # iPad window and control
python3 tool/uji_bahasa.py                                       # translations
```

The rest is in `tool/`; [build.yml](.github/workflows/build.yml) shows how each one is run.

## Code

- C (gnu11) for the program, plain JavaScript without a build step for the web pages.
- Comments and identifiers are in Indonesian, which is how the project started. English
  is fine for new code. Follow the style around your change.
- Text for users is written as `_("Indonesian")` with its English version in
  [src/bahasa.c](src/bahasa.c); in the GNOME panel as `T('Indonesian', 'English')`. If you do
  not speak Indonesian, write English in both and say so in the pull request.
- Do not copy code from projects under another license. If you adapt something with a
  compatible license, add it to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Commits

[Conventional Commits](https://www.conventionalcommits.org/) in English, for example
`fix(hotspot): follow the uplink channel`. Say in the pull request how you tested the
change and on which device.
