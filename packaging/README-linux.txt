SerialKit for Linux x64
=======================

Run:
  chmod +x serialkit
  ./serialkit

Requirements:
  GTK 4 and WebKitGTK 6.0 runtime libraries.

  Ubuntu 24.04 / Debian 13:
    sudo apt install libgtk-4-1 libwebkitgtk-6.0-4

  Fedora:
    sudo dnf install gtk4 webkitgtk6.0

The included serialkit.desktop file is optional. To add a launcher:
  1. Install serialkit to a directory in PATH, for example ~/.local/bin.
  2. Copy serialkit.desktop to ~/.local/share/applications/.
  3. Copy serialkit.png to ~/.local/share/icons/hicolor/128x128/apps/.

Serial ports usually require the user to be in the dialout group:
  sudo usermod -aG dialout $USER
Log out and back in after changing group membership.
