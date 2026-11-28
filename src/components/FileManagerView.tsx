import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Folder,
  FileText,
  FileCode2,
  Package,
  Upload,
  Plus,
  FolderPlus,
  Trash2,
  Save,
  ArrowLeft,
  Pencil,
  X,
  Search,
  Download,
  Copy,
  FolderInput,
  Archive,
  FileArchive,
  History,
  ArrowUpDown,
  Replace,
  Code2,
  CheckSquare,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { FileEntry, FileOperationEntry, ServerWithMetrics } from '../../shared/types.ts';

interface FileManagerViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileIcon(entry: FileEntry) {
  if (entry.isDirectory) return <Folder className="w-4 h-4 text-amber-500 shrink-0" />;
  if (entry.extension === '.zip' || entry.extension === '.tar' || entry.extension === '.gz') {
    return <FileArchive className="w-4 h-4 text-emerald-500 shrink-0" />;
  }
  if (entry.extension === '.jar' || entry.extension === '.disabled') {
    return <Package className="w-4 h-4 text-cyan-500 shrink-0" />;
  }
  if (['.yml', '.yaml', '.json', '.toml', '.properties', '.sh', '.mcmeta'].includes(entry.extension)) {
    return <FileCode2 className="w-4 h-4 text-blue-500 shrink-0" />;
  }
  return <FileText className="w-4 h-4 text-zinc-400 shrink-0" />;
}

function renderSyntaxTokens(line: string, ext: string): React.ReactNode {
  if (line.trimStart().startsWith('#') || line.trimStart().startsWith('//')) {
    return <span className="text-zinc-500 italic">{line}</span>;
  }
  if (ext === '.json') {
    const m = line.match(/^(\s*)"([^"]+)"(\s*:\s*)(.*)$/);
    if (m) {
      return (
        <>
          <span>{m[1]}</span>
          <span className="text-sky-400">"{m[2]}"</span>
          <span className="text-zinc-400">{m[3]}</span>
          <span className="text-amber-300">{m[4]}</span>
        </>
      );
    }
  }
  const kv = line.match(/^(\s*)([A-Za-z0-9_.-]+)(\s*[:=]\s*)(.*)$/);
  if (kv) {
    return (
      <>
        <span>{kv[1]}</span>
        <span className="text-cyan-400">{kv[2]}</span>
        <span className="text-zinc-400">{kv[3]}</span>
        <span className="text-emerald-300">{kv[4]}</span>
      </>
    );
  }
  return <span className="text-zinc-200">{line || ' '}</span>;
}

export function FileManagerView({ server, onServerUpdate, onNotify }: FileManagerViewProps) {
  const [currentPath, setCurrentPath] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [operations, setOperations] = useState<FileOperationEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'modified'>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [extractOnUpload, setExtractOnUpload] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [transferProgress, setTransferProgress] = useState<string | null>(null);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);

  const [editingFile, setEditingFile] = useState<{
    path: string;
    content: string;
    original: string;
  } | null>(null);
  const [savingFile, setSavingFile] = useState(false);
  const [showUnsavedPrompt, setShowUnsavedPrompt] = useState(false);
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [syntaxPreview, setSyntaxPreview] = useState(false);

  const [creatingMode, setCreatingMode] = useState<'file' | 'folder' | null>(null);
  const [newName, setNewName] = useState('');
  const [renamingPath, setRenamingPath] = useState<{ oldPath: string; name: string } | null>(null);
  const [bulkModal, setBulkModal] = useState<{
    action: 'copy' | 'move' | 'compress' | 'rename-single';
    paths: string[];
    targetValue: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  async function loadDirectory(dirPath: string = currentPath) {
    setLoading(true);
    try {
      const res = await api.listFiles(server.id, dirPath);
      setEntries(res.entries);
      setCurrentPath(res.path);
      setOperations(res.operations || []);
      setSelectedPaths([]);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDirectory('');
    setEditingFile(null);
  }, [server.id]);

  async function openEntry(entry: FileEntry) {
    if (entry.isDirectory) {
      await loadDirectory(entry.path);
      return;
    }
    try {
      const res = await api.readFile(server.id, entry.path);
      setEditingFile({ path: res.path, content: res.content, original: res.content });
      setShowUnsavedPrompt(false);
      setSyntaxPreview(false);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleSaveEditor() {
    if (!editingFile) return;
    setSavingFile(true);
    try {
      const res = await api.writeFile(server.id, editingFile.path, editingFile.content);
      onServerUpdate(res.server);
      setEditingFile({ ...editingFile, original: editingFile.content });
      onNotify(`Saved ${editingFile.path}`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingFile(false);
    }
  }

  function requestCloseEditor() {
    if (editingFile && editingFile.content !== editingFile.original) {
      setShowUnsavedPrompt(true);
      return;
    }
    setEditingFile(null);
  }

  function handleReplaceAll() {
    if (!editingFile || !findText) return;
    const parts = editingFile.content.split(findText);
    const count = Math.max(0, parts.length - 1);
    if (count === 0) {
      onNotify(`No matches for "${findText}"`, true);
      return;
    }
    setEditingFile({ ...editingFile, content: parts.join(replaceText) });
    onNotify(`Replaced ${count} occurrence${count === 1 ? '' : 's'}`);
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = newName.trim().replace(/^\/+/, '');
    if (!clean) return;
    const relPath = currentPath ? `${currentPath}/${clean}` : clean;
    try {
      if (creatingMode === 'folder') {
        await api.mkdir(server.id, relPath);
        onNotify(`Created folder ${clean}`);
      } else {
        const res = await api.writeFile(server.id, relPath, '');
        onServerUpdate(res.server);
        setEditingFile({ path: relPath, content: '', original: '' });
        onNotify(`Created file ${clean}`);
      }
      setCreatingMode(null);
      setNewName('');
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!renamingPath) return;
    const parent = renamingPath.oldPath.includes('/')
      ? renamingPath.oldPath.slice(0, renamingPath.oldPath.lastIndexOf('/'))
      : '';
    const nextRel = parent ? `${parent}/${renamingPath.name.trim()}` : renamingPath.name.trim();
    try {
      await api.renameFile(server.id, renamingPath.oldPath, nextRel);
      setRenamingPath(null);
      onNotify('Renamed entry');
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDelete(entry: FileEntry) {
    try {
      const res = await api.deleteFile(server.id, entry.path);
      onServerUpdate(res.server);
      if (editingFile?.path === entry.path) setEditingFile(null);
      onNotify(`Deleted ${entry.name}`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleCopySingle(entry: FileEntry) {
    const parent = entry.path.includes('/')
      ? entry.path.slice(0, entry.path.lastIndexOf('/'))
      : '';
    const dot = entry.name.lastIndexOf('.');
    const copyName =
      !entry.isDirectory && dot > 0
        ? `${entry.name.slice(0, dot)}-copy${entry.name.slice(dot)}`
        : `${entry.name}-copy`;
    const targetPath = parent ? `${parent}/${copyName}` : copyName;
    try {
      const res = await api.copyFile(server.id, entry.path, targetPath);
      onServerUpdate(res.server);
      onNotify(`Copied to ${targetPath}`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleExtractZip(entry: FileEntry) {
    setTransferProgress(`Extracting ${entry.name}...`);
    try {
      const res = await api.extractZip(server.id, entry.path, currentPath);
      onServerUpdate(res.server);
      onNotify(`Extracted ${res.filesExtracted} files from ${entry.name}`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setTransferProgress(null);
    }
  }

  async function handleBulkDelete() {
    if (selectedPaths.length === 0) return;
    setTransferProgress(`Deleting ${selectedPaths.length} items...`);
    try {
      const res = await api.bulkFiles(server.id, { action: 'delete', paths: selectedPaths });
      if (res.server) onServerUpdate(res.server);
      onNotify(`Deleted ${selectedPaths.length} selected entries`);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setTransferProgress(null);
    }
  }

  async function handleBulkModalSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!bulkModal) return;
    setTransferProgress(`Running ${bulkModal.action}...`);
    try {
      if (bulkModal.action === 'compress') {
        const archivePath = currentPath
          ? `${currentPath}/${bulkModal.targetValue.trim()}`
          : bulkModal.targetValue.trim();
        const res = await api.bulkFiles(server.id, {
          action: 'compress',
          paths: bulkModal.paths,
          archiveName: archivePath,
        });
        if (res.server) onServerUpdate(res.server);
        onNotify(`Created ZIP archive ${archivePath}`);
      } else if (bulkModal.action === 'copy' || bulkModal.action === 'move') {
        const res = await api.bulkFiles(server.id, {
          action: bulkModal.action,
          paths: bulkModal.paths,
          targetDir: bulkModal.targetValue.trim(),
        });
        if (res.server) onServerUpdate(res.server);
        onNotify(`${bulkModal.action === 'copy' ? 'Copied' : 'Moved'} ${bulkModal.paths.length} items`);
      }
      setBulkModal(null);
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setTransferProgress(null);
    }
  }

  async function handleBulkDownloadZip() {
    if (selectedPaths.length === 0) return;
    setTransferProgress(`Packaging ${selectedPaths.length} items as ZIP...`);
    try {
      await api.downloadSelectionZip(server.id, selectedPaths);
      onNotify('Downloaded ZIP selection');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setTransferProgress(null);
    }
  }

  async function uploadFileList(files: FileList | File[]) {
    if (files.length === 0) return;
    setUploadPercent(0);
    setTransferProgress(`Uploading ${files.length} file(s)...`);
    try {
      const res = await api.uploadFiles(server.id, currentPath, files, extractOnUpload, setUploadPercent);
      onServerUpdate(res.server);
      onNotify(
        `Uploaded ${res.uploaded.join(', ')}${extractOnUpload ? ' (auto-extracted ZIPs)' : ''}`
      );
      await loadDirectory(currentPath);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setTransferProgress(null);
      setUploadPercent(null);
    }
  }

  async function handleUploadChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files) {
      await uploadFileList(e.target.files);
      e.target.value = '';
    }
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await uploadFileList(e.dataTransfer.files);
    }
  }

  const breadcrumbs = currentPath ? currentPath.split('/') : [];

  const filteredEntries = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = entries.filter((entry) => (q ? entry.name.toLowerCase().includes(q) : true));
    return [...list].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      let cmp = 0;
      if (sortBy === 'size') cmp = a.sizeBytes - b.sizeBytes;
      else if (sortBy === 'modified') cmp = a.modifiedAt.localeCompare(b.modifiedAt);
      else cmp = a.name.localeCompare(b.name);
      return sortAsc ? cmp : -cmp;
    });
  }, [entries, filterText, sortBy, sortAsc]);

  function toggleSort(col: 'name' | 'size' | 'modified') {
    if (sortBy === col) setSortAsc((prev) => !prev);
    else {
      setSortBy(col);
      setSortAsc(true);
    }
  }

  if (editingFile) {
    const isDirty = editingFile.content !== editingFile.original;
    const lines = editingFile.content.split('\n');
    const ext = editingFile.path.includes('.')
      ? editingFile.path.slice(editingFile.path.lastIndexOf('.')).toLowerCase()
      : '';

    return (
      <div className="obsidian-panel rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-4 bg-zinc-50 dark:bg-zinc-900">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={requestCloseEditor}
              className="p-1.5 rounded-lg bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <span className="font-mono text-sm">/{editingFile.path}</span>
            {isDirty && <span className="text-xs text-amber-500 font-medium">Unsaved changes</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono text-zinc-500 mr-1 hidden sm:inline">
              {lines.length} lines · Ctrl+S save
            </span>
            <button
              type="button"
              onClick={() => setShowFindReplace((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 whitespace-nowrap ${
                showFindReplace
                  ? 'bg-blue-600/15 border-blue-500/40 text-blue-500'
                  : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
              }`}
            >
              <Replace className="w-3.5 h-3.5" />
              <span>Find &amp; Replace</span>
            </button>
            <button
              type="button"
              onClick={() => setSyntaxPreview((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 whitespace-nowrap ${
                syntaxPreview
                  ? 'bg-emerald-600/15 border-emerald-500/40 text-emerald-500'
                  : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>{syntaxPreview ? 'Edit Raw' : 'Highlight View'}</span>
            </button>
            <button
              type="button"
              onClick={requestCloseEditor}
              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs"
            >
              Close
            </button>
            <button
              type="button"
              disabled={savingFile}
              onClick={handleSaveEditor}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingFile ? 'Saving...' : 'Save File'}</span>
            </button>
          </div>
        </div>

        {showUnsavedPrompt && (
          <div className="px-4 py-2.5 bg-amber-500/15 border-b border-amber-500/30 text-xs flex flex-wrap items-center justify-between gap-3">
            <span className="text-amber-700 dark:text-amber-200 font-medium">
              You have unsaved changes in /{editingFile.path}. Discard or save before closing?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowUnsavedPrompt(false)}
                className="px-2.5 py-1 rounded border border-amber-500/40 text-xs"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowUnsavedPrompt(false);
                  setEditingFile(null);
                }}
                className="px-2.5 py-1 rounded bg-red-600 text-white text-xs"
              >
                Discard Changes
              </button>
            </div>
          </div>
        )}

        {showFindReplace && (
          <div className="px-4 py-2.5 bg-zinc-100 dark:bg-zinc-900/90 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              placeholder="Find text..."
              className="px-2.5 py-1 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono w-44"
            />
            <input
              type="text"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder="Replace with..."
              className="px-2.5 py-1 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono w-44"
            />
            <button
              type="button"
              onClick={handleReplaceAll}
              className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium whitespace-nowrap"
            >
              Replace All
            </button>
          </div>
        )}

        <div className="flex bg-[#06090F] h-[520px] overflow-hidden">
          <div
            aria-hidden="true"
            className="w-12 py-4 pr-3 text-right font-mono text-xs leading-relaxed text-zinc-600 select-none border-r border-zinc-800/70 bg-[#080C14] overflow-hidden"
          >
            {Array.from({ length: Math.max(1, lines.length) }, (_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
          {syntaxPreview ? (
            <div className="flex-1 h-full p-4 font-mono text-xs leading-relaxed overflow-auto whitespace-pre">
              {lines.map((line, i) => (
                <div key={i}>{renderSyntaxTokens(line, ext)}</div>
              ))}
            </div>
          ) : (
            <textarea
              value={editingFile.content}
              onChange={(e) => setEditingFile({ ...editingFile, content: e.target.value })}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault();
                  handleSaveEditor();
                  return;
                }
                if (e.key === 'Tab') {
                  e.preventDefault();
                  const target = e.currentTarget;
                  const start = target.selectionStart;
                  const end = target.selectionEnd;
                  const next =
                    editingFile.content.slice(0, start) + '  ' + editingFile.content.slice(end);
                  setEditingFile({ ...editingFile, content: next });
                  requestAnimationFrame(() => {
                    target.selectionStart = target.selectionEnd = start + 2;
                  });
                } else if (e.key === 'Enter') {
                  const target = e.currentTarget;
                  const start = target.selectionStart;
                  const lineStart = editingFile.content.lastIndexOf('\n', start - 1) + 1;
                  const currentLine = editingFile.content.slice(lineStart, start);
                  const indentMatch = currentLine.match(/^(\s+)/);
                  if (indentMatch) {
                    e.preventDefault();
                    const indent = indentMatch[1];
                    const next =
                      editingFile.content.slice(0, start) +
                      '\n' +
                      indent +
                      editingFile.content.slice(target.selectionEnd);
                    setEditingFile({ ...editingFile, content: next });
                    requestAnimationFrame(() => {
                      target.selectionStart = target.selectionEnd = start + 1 + indent.length;
                    });
                  }
                }
              }}
              spellCheck={false}
              className="flex-1 h-full p-4 bg-transparent text-zinc-100 font-mono text-xs leading-relaxed focus:outline-none resize-none overflow-auto"
            />
          )}
        </div>
      </div>
    );
  }

  const allSelected =
    filteredEntries.length > 0 && filteredEntries.every((e) => selectedPaths.includes(e.path));

  return (
    <div
      className="space-y-4"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* Public IP setup guide */}
      <section className="obsidian-panel rounded-xl p-4 sm:p-5 border border-cyan-500/25 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Make your Minecraft server public with playit.gg</h3>
            <p className="text-xs text-zinc-500 mt-1">Use a Playit tunnel if your host does not provide a directly reachable public IP.</p>
          </div>
          <a href="https://playit.gg/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center rounded-lg bg-cyan-600 hover:bg-cyan-500 px-4 py-2 text-xs font-semibold text-white">Add / Open playit.gg ↗</a>
        </div>
        <div className="rounded-lg bg-cyan-500/5 border border-cyan-500/20 p-3 text-xs text-zinc-600 dark:text-zinc-300">
          <p className="font-semibold text-zinc-800 dark:text-zinc-100 mb-2">Step-by-step setup</p>
          <ol className="list-decimal pl-4 space-y-1.5">
            <li>Open <a className="text-cyan-600 dark:text-cyan-400 underline" href="https://playit.gg/" target="_blank" rel="noopener noreferrer">playit.gg</a> and create a free account.</li>
            <li>Download the Playit agent for the operating system where this Minecraft server is running.</li>
            <li>Run the agent on the same machine/container as the Minecraft server and follow its login link to connect it to your account.</li>
            <li>In the Playit dashboard, create a tunnel and choose <b>Minecraft Java</b> (or Bedrock if you run Bedrock).</li>
            <li>Set the local destination to <b>127.0.0.1</b> and your server's actual game port (commonly <b>25565</b> for Java).</li>
            <li>Start the tunnel. Copy the public address and port shown by Playit and share it with players.</li>
          </ol>
          <p className="mt-2 text-amber-700 dark:text-amber-300">Important: keep the Playit agent running. If your host blocks running agents or outbound connections, ask the host to enable it. The Minecraft game port is not the panel website port.</p>
        </div>
      </section>

      {/* Toolbar */}
      <div className="obsidian-panel rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
          <button
            type="button"
            onClick={() => loadDirectory('')}
            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
          >
            /home/container
          </button>
          {breadcrumbs.map((part, idx) => {
            const target = breadcrumbs.slice(0, idx + 1).join('/');
            return (
              <React.Fragment key={target}>
                <span className="text-zinc-500">/</span>
                <button
                  type="button"
                  onClick={() => loadDirectory(target)}
                  className="hover:text-blue-500"
                >
                  {part}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Search files..."
              className="pl-8 pr-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs w-36 focus:outline-none focus:border-blue-500"
            />
          </div>

          <button
            type="button"
            disabled={filteredEntries.length === 0}
            onClick={() =>
              setSelectedPaths(allSelected ? [] : filteredEntries.map((item) => item.path))
            }
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 ${
              allSelected
                ? 'bg-blue-600/15 border-blue-500/40 text-blue-400'
                : 'bg-zinc-100 dark:bg-zinc-950 hover:bg-zinc-200 dark:hover:bg-zinc-900/70 border-zinc-200 dark:border-zinc-800'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5 text-blue-500" />
            <span>{allSelected ? 'Deselect All' : 'Select All'}</span>
          </button>

          <label className="flex items-center gap-1.5 text-xs text-zinc-500 cursor-pointer px-1">
            <input
              type="checkbox"
              checked={extractOnUpload}
              onChange={(e) => setExtractOnUpload(e.target.checked)}
              className="accent-blue-500"
            />
            <span>Auto-extract ZIP</span>
          </label>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={handleUploadChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title={`Upload files or compressed ZIPs up to ${Math.round(server.diskLimitMb / 1024)} GB allocated storage`}
            className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 hover:bg-zinc-200 dark:hover:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-blue-500" />
            <span>Upload Files / ZIP</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingMode('file');
              setNewName('');
            }}
            className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 hover:bg-zinc-200 dark:hover:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-500" />
            <span>New File</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingMode('folder');
              setNewName('');
            }}
            className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 hover:bg-zinc-200 dark:hover:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
            <span>New Folder</span>
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 hover:bg-zinc-200 dark:hover:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5 text-zinc-400" />
            <span>History</span>
          </button>
        </div>
      </div>

      {transferProgress && (
        <div className="px-4 py-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs font-mono text-blue-600 dark:text-blue-300 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span>{transferProgress}</span>
            {uploadPercent !== null && <span className="font-semibold tabular-nums">{uploadPercent}%</span>}
          </div>
          {uploadPercent !== null && <div className="h-2.5 w-full rounded-full bg-blue-950/15 dark:bg-zinc-800 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadPercent}>
            <div className="h-full rounded-full bg-blue-500 transition-[width] duration-150" style={{ width: `${uploadPercent}%` }} />
          </div>}
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectedPaths.length > 0 && (
        <div className="obsidian-panel border-blue-500/40 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium">
            {selectedPaths.length} item{selectedPaths.length === 1 ? '' : 's'} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBulkDownloadZip}
              className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-blue-500" />
              <span>Download ZIP</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setBulkModal({
                  action: 'compress',
                  paths: selectedPaths,
                  targetValue: `archive-${Date.now()}.zip`,
                })
              }
              className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Archive className="w-3.5 h-3.5 text-emerald-500" />
              <span>Compress ZIP</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setBulkModal({
                  action: 'copy',
                  paths: selectedPaths,
                  targetValue: currentPath || 'backups',
                })
              }
              className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy To</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setBulkModal({
                  action: 'move',
                  paths: selectedPaths,
                  targetValue: currentPath || '',
                })
              }
              className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Move To</span>
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected</span>
            </button>
          </div>
        </div>
      )}

      {creatingMode && (
        <form
          onSubmit={handleCreateSubmit}
          className="obsidian-panel border-blue-500/40 rounded-xl p-3 flex items-center gap-3"
        >
          <input
            type="text"
            autoFocus
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={creatingMode === 'folder' ? 'folder-name' : 'config.yml'}
            className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            Create {creatingMode === 'folder' ? 'Folder' : 'File'}
          </button>
          <button
            type="button"
            onClick={() => setCreatingMode(null)}
            className="p-1.5 text-zinc-400 hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {renamingPath && (
        <form
          onSubmit={handleRenameSubmit}
          className="obsidian-panel border-amber-500/40 rounded-xl p-3 flex items-center gap-3"
        >
          <span className="text-xs text-zinc-500">Rename to:</span>
          <input
            type="text"
            autoFocus
            required
            value={renamingPath.name}
            onChange={(e) => setRenamingPath({ ...renamingPath, name: e.target.value })}
            className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => setRenamingPath(null)}
            className="p-1.5 text-zinc-400 hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {bulkModal && (
        <form
          onSubmit={handleBulkModalSubmit}
          className="obsidian-panel border-blue-500/40 rounded-xl p-3 flex flex-wrap items-center gap-3"
        >
          <span className="text-xs font-medium capitalize">
            {bulkModal.action === 'compress'
              ? 'ZIP Archive Name:'
              : `Target Directory (${bulkModal.action}):`}
          </span>
          <input
            type="text"
            autoFocus
            required={bulkModal.action === 'compress'}
            value={bulkModal.targetValue}
            onChange={(e) => setBulkModal({ ...bulkModal, targetValue: e.target.value })}
            placeholder={
              bulkModal.action === 'compress' ? 'bundle.zip' : 'target/subfolder (blank for root)'
            }
            className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
          >
            Confirm
          </button>
          <button
            type="button"
            onClick={() => setBulkModal(null)}
            className="p-1.5 text-zinc-400 hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {showHistory && (
        <div className="obsidian-panel rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>File Operation History ({operations.length})</span>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="text-zinc-400 hover:text-zinc-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {operations.length === 0 ? (
            <div className="text-xs text-zinc-500">No file operations logged yet.</div>
          ) : (
            <div className="max-h-40 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
              {operations.slice(0, 20).map((op) => (
                <div key={op.id} className="py-1.5 flex items-center justify-between gap-3">
                  <div className="font-mono truncate">
                    <span className="text-blue-500">{op.action}</span> · {op.path}
                    {op.targetPath ? ` -> ${op.targetPath}` : ''} ({op.details})
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                    {op.actor} · {new Date(op.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Directory Table */}
      <div
        className={`obsidian-panel rounded-xl overflow-hidden transition-colors ${
          isDragging ? 'border-blue-500 bg-blue-500/10' : ''
        }`}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-200 dark:border-zinc-800/90 text-xs text-zinc-500 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-900/90">
                <th className="py-2.5 px-4 w-9">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) =>
                      setSelectedPaths(
                        e.target.checked ? filteredEntries.map((item) => item.path) : []
                      )
                    }
                    className="accent-blue-500"
                  />
                </th>
                <th className="py-2.5 px-3 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-blue-500"
                  >
                    <span>Name</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium">Mode</th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('size')}
                    className="inline-flex items-center gap-1 hover:text-blue-500"
                  >
                    <span>Size</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('modified')}
                    className="inline-flex items-center gap-1 hover:text-blue-500"
                  >
                    <span>Modified</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
              {currentPath && (
                <tr
                  onClick={() => {
                    const parent = currentPath.includes('/')
                      ? currentPath.slice(0, currentPath.lastIndexOf('/'))
                      : '';
                    loadDirectory(parent);
                  }}
                  className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70 cursor-pointer transition-colors"
                >
                  <td className="py-2.5 px-4" />
                  <td className="py-2.5 px-3 font-mono text-blue-500 flex items-center gap-2.5">
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>..</span>
                  </td>
                  <td className="py-2.5 px-3 text-zinc-500">—</td>
                  <td className="py-2.5 px-3 text-right text-zinc-500">—</td>
                  <td className="py-2.5 px-3 text-right text-zinc-500">—</td>
                  <td className="py-2.5 px-4 text-right text-zinc-500">—</td>
                </tr>
              )}

              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-zinc-500">
                    Loading directory...
                  </td>
                </tr>
              ) : filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-zinc-500">
                    {entries.length === 0
                      ? 'Directory is empty. Drag and drop files or ZIP archives here.'
                      : 'No files match your search.'}
                  </td>
                </tr>
              ) : (
                filteredEntries.map((entry) => {
                  const checked = selectedPaths.includes(entry.path);
                  const isZip = entry.extension === '.zip' && !entry.isDirectory;
                  return (
                    <tr
                      key={entry.path}
                      className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedPaths((prev) =>
                              e.target.checked
                                ? [...prev, entry.path]
                                : prev.filter((p) => p !== entry.path)
                            )
                          }
                          className="accent-blue-500"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => openEntry(entry)}
                          className="flex items-center gap-2.5 font-mono hover:text-blue-500 transition-colors text-left"
                        >
                          {getFileIcon(entry)}
                          <span>{entry.name}</span>
                          {entry.extension && !entry.isDirectory && (
                            <span className="text-[10px] text-zinc-500">{entry.extension}</span>
                          )}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-500">
                        {entry.permissions}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {formatBytes(entry.sizeBytes)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-zinc-500 tabular-nums">
                        {entry.modifiedAt.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {isZip && (
                            <button
                              type="button"
                              onClick={() => handleExtractZip(entry)}
                              title="Extract ZIP here"
                              className="px-2 py-1 rounded bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-500 text-[11px] font-medium whitespace-nowrap"
                            >
                              Extract
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => api.downloadFileOrFolder(server.id, entry.path)}
                            title={entry.isDirectory ? 'Download folder as ZIP' : 'Download file'}
                            className="p-1 text-zinc-400 hover:text-blue-500"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopySingle(entry)}
                            title="Duplicate"
                            className="p-1 text-zinc-400 hover:text-emerald-500"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingPath({ oldPath: entry.path, name: entry.name })}
                            title="Rename"
                            className="p-1 text-zinc-400 hover:text-zinc-200"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(entry)}
                            title="Delete"
                            className="p-1 text-zinc-400 hover:text-red-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
