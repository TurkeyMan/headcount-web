# rpmbuild finds the libraries the programs are linked with by itself. Those the app brings along are neither asked of the
# system nor offered to other programs, and the programs stay as they were packed.
%global __requires_exclude ^lib(ffmpeg|EGL|GLESv2|vk_swiftshader|vulkan)\\.so
%global __provides_exclude_from ^/usr/lib/headcount-desktop/
%global debug_package %{nil}
%global _build_id_links none
%global __os_install_post %{nil}
%global _binary_payload w19.zstdio

Name: headcount-desktop
Version: %{version}
Release: 1
Summary: Headcount, as an app on your desktop
License: LicenseRef-Proprietary
Requires: libnotify, libsecret, xdg-utils

%description
Headcount, as an app on your desktop.

%install
cp -a %{tree}/. %{buildroot}

%files
%defattr(-,root,root,-)
/usr/bin/headcount-desktop
/usr/lib/headcount-desktop
/usr/share/applications/headcount-desktop.desktop
/usr/share/icons/hicolor/scalable/apps/headcount-desktop.svg
