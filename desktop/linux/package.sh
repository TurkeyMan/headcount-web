#!/bin/bash
# Makes a Linux package of the packed app with the system's own tool, as any user but root:
#   linux/package.sh deb|rpm|arch <folder of the packed app> <version> <folder for the package>
set -euo pipefail
kind=$1 app=$(realpath "$2") version=$3 here=$(dirname "$(realpath "$0")")
mkdir -p "$4" && out=$(realpath "$4")
work=$(mktemp -d) && trap 'rm -rf "$work"' EXIT
tree=$work/tree

# Every package holds the same files in the same places.
mkdir -p "$tree"/usr/{bin,lib,share/applications,share/icons/hicolor/scalable/apps}
cp -a "$app" "$tree/usr/lib/headcount-desktop"
ln -s ../lib/headcount-desktop/Headcount "$tree/usr/bin/headcount-desktop"
cp "$here/headcount-desktop.desktop" "$tree/usr/share/applications/"
cp "$here/../icon.svg" "$tree/usr/share/icons/hicolor/scalable/apps/headcount-desktop.svg"
chmod -R u=rwX,go=rX "$tree"
# Chromium shuts its pages in with this where the system lets no ordinary program do so.
chmod 4755 "$tree/usr/lib/headcount-desktop/chrome-sandbox"

case $kind in
  deb)
    size=$(du -sk "$tree" | cut -f1)
    mkdir "$tree/DEBIAN"
    sed "s/@version@/$version/; s/@size@/$size/" "$here/control" > "$tree/DEBIAN/control"
    dpkg-deb --root-owner-group -Zxz --build "$tree" "$out" ;;
  rpm)
    rpmbuild -bb --target x86_64 --define "_topdir $work/rpm" --define "_rpmdir $out" --define '_build_name_fmt %%{NAME}-%%{VERSION}-%%{RELEASE}.%%{ARCH}.rpm' \
      --define "version $version" --define "tree $tree" "$here/headcount-desktop.spec" ;;
  arch)
    cp "$here/PKGBUILD" "$work/"
    echo 'source /etc/makepkg.conf; COMPRESSZST=(zstd -c -T0 -19 -)' > "$work/makepkg.conf"
    cd "$work" && tree=$tree version=$version PKGDEST=$out makepkg --config "$work/makepkg.conf" --nodeps ;;
  *) echo "No such kind of package: $kind" >&2; exit 2 ;;
esac
