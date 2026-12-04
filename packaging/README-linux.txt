SerialKit for Linux x64
=======================

Install:
  Debian / Ubuntu:
    sudo apt install ./SerialKit-<version>-linux-x64.deb

  Fedora / RHEL:
    sudo dnf install ./SerialKit-<version>-linux-x64.rpm

After installation, start SerialKit from the desktop menu or run:
  serialkit

Requirements:
  GTK 4 and WebKitGTK 6.0 runtime libraries. The deb/rpm packages declare
  these dependencies for their respective distributions.

  Ubuntu 24.04 / Debian 13:
    sudo apt install libgtk-4-1 libwebkitgtk-6.0-4

  Fedora:
    sudo dnf install gtk4 webkitgtk6.0

Serial ports usually require the user to be in the dialout group:
  sudo usermod -aG dialout $USER
Log out and back in after changing group membership.

The package installs /usr/local/bin/serialkit, a desktop entry, and an icon.
