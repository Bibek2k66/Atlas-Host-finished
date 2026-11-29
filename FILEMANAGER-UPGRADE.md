# AtlasHost File Manager Upgrade

## Reference clarification
The supplied JTG `install.sh` is a Linux installation/management script. It bootstraps dependencies,
configures Docker/Node/Java and starts the JTG panel; it does not contain the panel's File Manager
implementation or its upload/ZIP UI. AtlasHost's own File Manager implementation is therefore retained.

## Included change
- Selected-file/folder ZIP downloads now build the archive on disk with Python `zipfile` and ZIP64,
  then stream the result to the browser. This avoids creating a complete multi-GB ZIP Buffer in Node RAM.
- Selected paths are validated against the server workspace; symlinks are not followed while archiving.
- Temporary download archives are removed after the response closes or fails.

## Existing AtlasHost systems retained
- 4 MiB resumable upload chunks and retry/progress queue.
- Per-server disk quota checks and configured upload caps (up to 100 GiB where storage permits).
- ZIP extraction with streamed extraction and path traversal checks.
- Server-side ZIP creation for saved archives, plus file/folder download.

## Important deployment note
A configured 100 GiB upload ceiling is not a promise that the host can store 100 GiB. The node's free
disk, per-server quota, temporary upload space, reverse-proxy body/time limits and browser storage
all remain practical limits. Keep the reverse proxy request body limit above the 4 MiB chunk size.
