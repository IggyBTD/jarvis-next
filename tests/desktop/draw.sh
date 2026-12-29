#!/bin/sh
# Compiles the Windows helper with mono and draws its states without Windows: tests/desktop/draw.sh /some/folder  -> board.png there
set -e; cd "$(dirname "$0")/../.."; out="${1:?a folder}"; mkdir -p "$out"
mcs -langversion:5 -target:library -out:"$out/uia.dll" tests/desktop/uia-stubs.cs
mcs -langversion:5 -main:Preview -out:"$out/preview.exe" -r:"$out/uia.dll" -r:System.Windows.Forms.dll -r:System.Drawing.dll -r:System.Web.Extensions.dll agent/desktop/*.cs tests/desktop/preview.cs
MONO_PATH="$out" mono "$out/preview.exe" "$out/board.png"
