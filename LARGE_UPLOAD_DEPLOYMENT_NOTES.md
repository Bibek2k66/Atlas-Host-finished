# AtlasHost upload configuration and deployment notes

## Upload settings
- Maximum individual file size: 100 GiB (subject to server disk quota).
- Chunk size: 4 MiB, restored to the original known-working request size for reverse-proxy compatibility.
- Parallel chunk transfers: 6, preserving the original transfer concurrency.
- Large files are sliced into chunks in the browser; the complete file is not read into one ArrayBuffer.
- If IndexedDB rejects persistence, the upload continues from the original File object in the current page. A full refresh may not be resumable if the browser could not persist the file.

## Important
A 100 GB configured maximum does not guarantee that the host can store or accept 100 GB. Disk quota, temporary disk headroom, reverse-proxy request limits, server timeouts, and bandwidth must all support it. Upload speed cannot exceed the user's upload bandwidth or the server's available write speed.

## Reverse proxy
The application sends 4 MiB chunks. Configure the proxy/body limit to comfortably exceed 4 MiB (for example 8 MiB or more) and allow sufficient request timeouts. The Express raw-body route is configured for 16 MiB.

## Troubleshooting
If the upload queue does not move from queued, inspect the browser Console and Network tabs for the `/files/upload/init` request. If initialization succeeds but chunks fail, inspect the PUT request to `/files/upload/<uploadId>/chunk/<index>` and the server terminal. HTTP 413 usually indicates a proxy/body-size limit; 401/403 indicates authentication/permissions; 404 indicates a route/session mismatch.
