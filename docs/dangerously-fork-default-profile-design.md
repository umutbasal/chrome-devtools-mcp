# `--dangerously-fork-default-profile` design note

Status: blocked

## Goal

The requested flag would launch Chrome against a disposable writable fork of the
full browser user-data root for the selected channel, while keeping the source
profile read-only and unmodified.

Non-goals for this design:

- No full-clone fallback.
- No symlink tree or hardlink tree.
- No manual per-run setup by the user.
- No platform carve-outs; the solution must work on macOS, Linux, and Windows.

## Research gate

The feature only ships if one design satisfies all of the following:

- Works on macOS, Linux, and Windows.
- Can be driven by the Node server automatically.
- Fits the npm package distribution model used by this repo.
- Supports deterministic teardown.
- Can be validated with an integration test that proves writes land only in the
disposable layer.

No candidate cleared that bar.

## Candidate 1: sidecar helper using OS-native overlay or virtualization APIs

### Linux

Linux has a real overlay filesystem. OverlayFS merges a `lowerdir` with a
writable `upperdir` and `workdir`, and writes are copied up into the upper
layer on demand. That part of the requirement is a good fit.

Problems:

- `mount(2)` requires `CAP_SYS_ADMIN` to mount filesystems, so a generic Node
process cannot rely on it unconditionally.
- Newer kernels can allow overlayfs in a user namespace, but that still depends
on kernel version and namespace policy rather than a stable cross-distro
userland contract.
- OverlayFS also requires upper/work layer filesystem features such as xattrs
and `d_type`, so it is not universally available even on Linux hosts.

Conclusion: viable on some Linux systems, not a dependable all-Linux or
cross-platform primitive for this npm package.

References:

- [Overlay Filesystem - Linux kernel docs](https://docs.kernel.org/filesystems/overlayfs.html)
- [mount(2) - CAP_SYS_ADMIN required](https://man7.org/linux/man-pages/man2/mount.2.html)
- [user_namespaces(7) - overlayfs since Linux 5.11 in user namespaces](https://man7.org/linux/man-pages/man7/user_namespaces.7.html)

### Windows

Windows has native virtualization-style APIs, but both families are a poor fit
for this repo:

- ProjFS is explicitly provider-based, requires a virtualization root, provider
callbacks, and startup through `PrjStartVirtualizing`.
- ProjFS also ships as an optional Windows component that must be enabled
first, including elevated PowerShell and sometimes a reboot.
- Cloud Files is also provider-oriented and expects sync-root registration and
sync-provider lifecycle management rather than a throwaway local overlay.

Conclusion: Windows can do projection, but not in a way that satisfies the
repo's "works out of the box from npm with no manual setup" constraint.

References:

- [Projected File System programming guide](https://learn.microsoft.com/en-us/windows/win32/projfs/projfs-programming-guide)
- [Enabling Windows Projected File System](https://learn.microsoft.com/en-us/windows/win32/projfs/enabling-windows-projected-file-system)
- [PrjStartVirtualizing](https://learn.microsoft.com/en-us/windows/win32/api/projectedfslib/nf-projectedfslib-prjstartvirtualizing)
- [Cloud Sync Engines](https://learn.microsoft.com/en-us/windows/win32/cfapi/cloud-files-api-portal)
- [Cloud Filter Functions](https://learn.microsoft.com/en-us/windows/win32/cfapi/cloud-files-functions)

### macOS

macOS does not expose a supported, documented equivalent to Linux OverlayFS or
Windows ProjFS for this use case. The local APFS copy-on-write primitives are
file cloning and snapshots, not a general writable overlay for an arbitrary
directory tree that a Node package can mount and tear down portably.

macOS does have a legacy `mount -o union` namespace mode, but that is not a
documented, cross-version copy-on-write profile fork API comparable to
OverlayFS. It also does not solve the wider all-platform packaging problem.

Conclusion: no supported macOS primitive was found that provides a true
copy-on-write directory overlay compatible with this scope.

References:

- `clonefile(2)` local man page on macOS
- `tmutil(8)` local man page on macOS

### Verdict

Rejected. There is no sidecar-helper design that clears the all-platform,
no-manual-setup, npm-distributed gate.

## Candidate 2: snapshot or reflink-style fork

This category uses filesystem-native copy-on-write duplication rather than a
mounted overlay.

### macOS / APFS

`clonefile(2)` creates copy-on-write clones of files and may clone directory
hierarchies, but the man page explicitly says cloning directories is strongly
discouraged, only works when source and destination are on the same filesystem,
and is not supported on all volumes.

### Linux

Linux reflink and snapshot features are filesystem-specific. Examples include
reflink-capable filesystems and subvolume snapshots, but there is no portable
directory-tree snapshot primitive across ext4, xfs, btrfs, and other common
targets that this package can assume.

### Windows

There is no general-purpose, user-profile-friendly directory-tree reflink or
snapshot primitive available across standard Windows installations and common
desktop filesystems that matches this feature contract.

### Verdict

Rejected. Snapshot/reflink approaches are filesystem-specific and do not
provide a universal all-platform solution for a disposable fork of an arbitrary
Chrome user-data root.

References:

- `clonefile(2)` local man page on macOS
- [Overlay Filesystem - Linux kernel docs](https://docs.kernel.org/filesystems/overlayfs.html)

## Candidate 3: Chrome launch semantics

Chrome does not provide a launch flag that says "fork this existing user data
directory into a disposable writable overlay". The supported mechanism is
`--user-data-dir=<path>`, which only points Chrome at a directory. It does not
create a protected fork of another profile, nor does it guarantee source
immutability.

`autoConnect`, `browserUrl`, and `wsEndpoint` connect to an existing browser
process instead of creating an isolated fork. That fails the requirement
because the source profile remains live and writable by the connected browser.

Verdict: rejected. Chrome launch semantics do not supply this feature.

## Explicitly rejected alternatives

- Symlink trees: Chrome may follow links back to the source tree, which breaks
the "never mutate the source" guarantee.
- Hardlink trees: writes can require copy-up logic that the filesystem does not
provide for us; without a real overlay, they do not meet the isolation
requirement.
- Silent fallback to full clone: directly rejected by the requested scope.

## Final decision

Do not add `--dangerously-fork-default-profile` in this repo at this time.

The current feature request is blocked because no design satisfies all of:

- true read-only source profile semantics
- automatic disposable writable layer
- macOS + Linux + Windows support
- npm distribution with no manual system setup

## What would unblock this later

At least one of the following assumptions would need to change:

- Narrow the scope to a single platform family, most plausibly Linux.
- Allow a native installer or manual OS feature enablement outside npm.
- Allow a clone-based implementation.
- Accept a platform-specific helper with distinct behavior on each OS.