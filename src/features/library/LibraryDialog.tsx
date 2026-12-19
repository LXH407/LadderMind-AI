/**
 * 功能块库管理面板（v5）。
 *
 * 三个动作都围绕同一份库文件格式（`laddermind-library`）：
 * - **导出**：把当前项目的 FUNCTION_BLOCK + 全部 UDT 打包成库文件（可下载，也写入本地库列表）；
 * - **导入 / 安装**：解析 → 冲突确认（覆盖 / 另存为新版本 / 取消）→ 合并进项目 + 记引用；
 * - **删除**：未被当前项目引用的库可直接删；被引用的库要二次确认（项目内定义不受影响）。
 *
 * 面板只在打开时挂载（与工程视图一致），关闭后不订阅项目、不读编译产物。
 */
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InstalledLibrary, LibraryFile, ProjectLibraryRef } from '../../types';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { simStore } from '../../store/simStore';
import { toast } from '../../store/actions';
import { downloadJson } from '../../utils/download';
import { nowIso } from '../../utils/time';
import { getPous } from '../../project/pous';
import {
  closeLibrary,
  libraryStore,
  listInstalledLibraries,
  removeInstalledLibrary,
  upsertInstalledLibrary,
} from '../../library/catalog';
import { buildLibrary } from '../../library/build';
import { applyLibraryToProject, findConflict, resolveDependencies, type InstallConflict } from '../../library/install';
import { buildLibraryBundle, parseLibraryText } from '../../library/parse';
import { bumpPatch, compareVersions, maxVersion } from '../../library/version';
import './library.css';

interface PendingInstall {
  library: LibraryFile;
  conflict: InstallConflict | null;
  /** 批量导入时剩余的库 */
  rest: LibraryFile[];
}

/** 库名只允许 ASCII 标识符：把项目名里的中文 / 符号替换成 -，避免默认值非法 */
function defaultLibraryName(projectName: string): string {
  const slug = projectName
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return `${slug || 'my'}-lib`;
}

function sourceLabel(source: InstalledLibrary['source']): string {
  if (source === 'project-export') return '项目导出';
  if (source === 'import') return '外部导入';
  return '内置示例';
}

export function LibraryPanel({ isMobile }: { isMobile: boolean }) {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const libraries = useStoreSelector(libraryStore, (state) => state.libraries);
  const simStatus = useStoreSelector(simStore, (state) => state.status);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [exporting, setExporting] = useState(false);
  const [name, setName] = useState(defaultLibraryName(project.name));
  const [version, setVersion] = useState('1.0.0');
  const [description, setDescription] = useState('');
  const [selectedFbs, setSelectedFbs] = useState<string[]>([]);
  const [pending, setPending] = useState<PendingInstall | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fbPous = useMemo(() => getPous(project).filter((pou) => pou.kind === 'FUNCTION_BLOCK'), [project]);
  const refs: ProjectLibraryRef[] = project.libraries ?? [];
  const referencedNames = new Set(refs.map((ref) => ref.name.toUpperCase()));
  const referencedCount = refs.length;
  const locked = simStatus === 'running';

  const conflictOf = useMemo(() => {
    const map = new Map<string, string>();
    refs.forEach((ref) => {
      const installed = libraries.find((library) => library.name.toUpperCase() === ref.name.toUpperCase());
      if (!installed) map.set(ref.name.toUpperCase(), '本地未安装');
      else if (installed.version !== ref.version) map.set(ref.name.toUpperCase(), `本地 ${installed.version} ≠ 引用 ${ref.version}`);
    });
    return map;
  }, [refs, libraries]);

  /** 安装一个库到项目（并写目录）；版本号可被"另存为新版本"覆盖 */
  const install = (library: LibraryFile, source: InstalledLibrary['source'], versionOverride?: string) => {
    if (locked) {
      toast('warning', '仿真运行中不能安装 / 卸载功能块库，请先暂停或复位');
      return false;
    }
    const currentProject = projectStore.getState().project;
    const installed = listInstalledLibraries();
    const result = applyLibraryToProject(currentProject, library, installed, {
      version: versionOverride,
      source,
    });
    if (!result.ok) {
      toast('danger', `安装失败：${result.error}`);
      return false;
    }
    const record = upsertInstalledLibrary(library, source, { version: versionOverride });
    projectStore.dispatch({ type: 'project/applyLibrary', project: result.project });
    const changed = [
      result.added.length > 0 ? `新增 ${result.added.join(', ')}` : '',
      result.replaced.length > 0 ? `替换 ${result.replaced.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('；');
    toast('success', `已安装库 ${record.name}@${record.version}${changed ? `：${changed}` : ''}`);
    if (!result.resolved) {
      toast('warning', `依赖缺失：${result.missing.map((dep) => `${dep.name}@${dep.version}`).join(', ')}（编译会报 W8001）`);
    }
    return true;
  };

  /** 依次处理导入队列；遇到冲突就停下来等用户选择 */
  const drain = (queue: LibraryFile[], source: InstalledLibrary['source']) => {
    const rest = [...queue];
    while (rest.length > 0) {
      const next = rest.shift()!;
      const conflict = findConflict(listInstalledLibraries(), next);
      if (conflict) {
        setPending({ library: next, conflict, rest });
        return;
      }
      if (!install(next, source)) return;
    }
    setPending(null);
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = parseLibraryText(text);
      if (!parsed.ok) {
        toast('danger', `导入失败：${parsed.error}`);
        return;
      }
      parsed.warnings.forEach((warning) => toast('warning', warning));
      toast('success', `已解析 ${parsed.value.length} 个库，开始安装`);
      drain(parsed.value, 'import');
    } catch {
      toast('danger', '导入失败：无法读取文件内容');
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    try {
      const built = buildLibrary({
        project,
        name,
        version,
        description,
        fbNames: selectedFbs.length > 0 ? selectedFbs : fbPous.map((pou) => pou.name),
        installed: listInstalledLibraries(),
        createdAt: nowIso(),
      });
      downloadJson(`${built.library.name}-${built.library.version}.json`, built.library);
      upsertInstalledLibrary(built.library, 'project-export');
      built.warnings.forEach((warning) => toast('warning', warning));
      toast('success', `已导出库 ${built.library.name}@${built.library.version}（${built.library.fbTypes.length} 个 FB / ${built.library.udts.length} 个 UDT）`);
      // 记一条项目引用：内容已经是项目内的定义，等价于"这个项目用到了该库版本"
      const installed = listInstalledLibraries();
      const result = applyLibraryToProject(project, built.library, installed, {
        version: built.library.version,
        source: 'project-export',
      });
      if (result.ok) projectStore.dispatch({ type: 'project/applyLibrary', project: result.project });
      setExporting(false);
    } catch (error) {
      toast('danger', error instanceof Error ? error.message : '导出失败');
    }
  };

  const handleExportAll = () => {
    if (libraries.length === 0) {
      toast('warning', '本地库列表为空，没有可导出的库');
      return;
    }
    const bundle = buildLibraryBundle(libraries, nowIso());
    downloadJson('laddermind-libraries.json', bundle);
    toast('success', `已导出全部 ${libraries.length} 个库（合集文件）`);
  };

  const handleRemoveAllUnreferenced = () => {
    const stale = libraries.filter((library) => !referencedNames.has(library.name.toUpperCase()));
    if (stale.length === 0) {
      toast('warning', '没有被引用的库可删除');
      return;
    }
    stale.forEach((library) => removeInstalledLibrary(library.name));
    toast('success', `已删除 ${stale.length} 个未被引用的库`);
  };

  const resolveConflict = (choice: 'overwrite' | 'new-version' | 'cancel') => {
    if (!pending) return;
    const { library, conflict, rest } = pending;
    setPending(null);
    if (choice === 'cancel') {
      toast('warning', `已取消安装 ${library.name}@${library.version}`);
      drain(rest, 'import');
      return;
    }
    if (choice === 'overwrite') {
      if (install(library, 'import')) drain(rest, 'import');
      return;
    }
    const nextVersion = bumpPatch(maxVersion(conflict?.existing.version ?? '0.0.0', library.version));
    if (install(library, 'import', nextVersion)) drain(rest, 'import');
  };

  const referenceTo = (library: InstalledLibrary) => {
    if (locked) {
      toast('warning', '仿真运行中不能安装功能块库，请先暂停');
      return;
    }
    const result = applyLibraryToProject(project, library, listInstalledLibraries(), {
      version: library.version,
      source: library.source,
    });
    if (!result.ok) {
      toast('danger', `引用失败：${result.error}`);
      return;
    }
    projectStore.dispatch({ type: 'project/applyLibrary', project: result.project });
    toast('success', `已引用 ${library.name}@${library.version}，FB / UDT 已合并进项目`);
  };

  return (
    <div
      className="lm-lib"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !pending) closeLibrary();
      }}
    >
      <div
        className={`lm-lib__card${isMobile ? ' lm-lib__card--mobile' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lm-lib-title"
        data-library-open="true"
        data-library-count={libraries.length}
      >
        <header className="lm-lib__head">
          <div>
            <span className="lm-lib__eyebrow">功能块库 · 导入 / 导出 / 版本</span>
            <h2 className="lm-lib__title" id="lm-lib-title">
              库管理
            </h2>
          </div>
          <div className="lm-lib__summary">
            <Badge tone="neutral">本地库 {libraries.length}</Badge>
            <Badge tone="primary">项目引用 {referencedCount}</Badge>
            <Badge tone={locked ? 'warning' : 'success'}>{locked ? '运行中 · 安装锁定' : '可安装'}</Badge>
          </div>
          <button type="button" className="lm-lib__close" aria-label="关闭库管理" onClick={closeLibrary}>
            ×
          </button>
        </header>

        <div className="lm-lib__toolbar">
          <Button
            size="sm"
            variant="primary"
            data-library-action="export-open"
            onClick={() => {
              setExporting((open) => !open);
              setSelectedFbs(fbPous.map((pou) => pou.name));
            }}
          >
            导出当前项目为库
          </Button>
          <Button size="sm" data-library-action="import" onClick={() => fileRef.current?.click()} disabled={busy}>
            导入库文件
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="lm-lib__file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              void handleImport(file);
              event.target.value = '';
            }}
          />
          <Button size="sm" data-library-action="export-all" onClick={handleExportAll}>
            导出全部
          </Button>
          <Button size="sm" variant="danger" data-library-action="remove-unreferenced" onClick={handleRemoveAllUnreferenced}>
            删除未被引用的库
          </Button>
        </div>

        {exporting ? (
          <form
            className="lm-lib__form"
            data-library-export-form
            onSubmit={(event) => {
              event.preventDefault();
              handleExport();
            }}
          >
            <div className="lm-lib__form-grid">
              <label className="lm-lib__field">
                <span>库名</span>
                <input value={name} onChange={(event) => setName(event.target.value)} aria-label="库名" required />
              </label>
              <label className="lm-lib__field">
                <span>版本（X.Y.Z）</span>
                <input value={version} onChange={(event) => setVersion(event.target.value)} aria-label="库版本" required />
              </label>
              <label className="lm-lib__field lm-lib__field--wide">
                <span>描述</span>
                <input value={description} onChange={(event) => setDescription(event.target.value)} aria-label="库描述" />
              </label>
            </div>
            <div className="lm-lib__fb-picker">
              <span className="lm-lib__fb-picker-title">打包哪些功能块（UDT 始终全部打包）</span>
              {fbPous.length === 0 ? (
                <span className="lm-lib__fb-picker-empty">当前项目没有 FUNCTION_BLOCK，请先新建功能块</span>
              ) : (
                fbPous.map((pou) => (
                  <label key={pou.id} className="lm-lib__fb-option">
                    <input
                      type="checkbox"
                      checked={selectedFbs.includes(pou.name)}
                      onChange={(event) =>
                        setSelectedFbs((current) =>
                          event.target.checked ? [...current, pou.name] : current.filter((item) => item !== pou.name),
                        )
                      }
                    />
                    <span>{pou.name}</span>
                  </label>
                ))
              )}
            </div>
            <div className="lm-lib__form-actions">
              <Button size="sm" variant="primary" type="submit">
                导出并记录引用
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setExporting(false)}>
                取消
              </Button>
            </div>
          </form>
        ) : null}

        <div className="lm-lib__list">
          {libraries.length === 0 ? (
            <p className="lm-lib__empty">
              本地还没有库。可以把当前项目的功能块导出成库文件（JSON），也可以在另一台机器导入库文件后安装。
            </p>
          ) : (
            libraries.map((library) => {
              const referenced = referencedNames.has(library.name.toUpperCase());
              const dependencyState = resolveDependencies(library.dependencies, libraries);
              const warn = conflictOf.get(library.name.toUpperCase());
              return (
                <article key={`${library.name}@${library.version}`} className="lm-lib__item" data-library-item={library.name}>
                  <div className="lm-lib__item-head">
                    <span className="lm-lib__item-name">{library.name}</span>
                    <Badge tone="outline">v{library.version}</Badge>
                    <Badge tone={library.source === 'project-export' ? 'primary' : 'neutral'}>{sourceLabel(library.source)}</Badge>
                    {referenced ? <Badge tone="success">当前项目已引用</Badge> : null}
                    {warn ? <Badge tone="warning">{warn}</Badge> : null}
                  </div>
                  <p className="lm-lib__item-meta">
                    {library.fbTypes.length} 个 FB（{library.fbTypes.map((fb) => fb.name).join(', ') || '—'}） ·{' '}
                    {library.udts.length} 个 UDT · 指纹 {library.hash.slice(-8)}
                  </p>
                  <p className="lm-lib__item-deps">
                    依赖：
                    {library.dependencies.length === 0
                      ? '无'
                      : library.dependencies
                          .map((dep) => {
                            const installedDep = libraries.find((item) => item.name.toUpperCase() === dep.name.toUpperCase());
                            const ok = installedDep && compareVersions(installedDep.version, dep.version) === 0;
                            return `${dep.name}@${dep.version}${ok ? '' : '（缺失）'}`;
                          })
                          .join('、')}
                    {!dependencyState.resolved ? ' · 安装 / 编译会给出依赖缺失诊断' : ''}
                  </p>
                  <div className="lm-lib__item-actions">
                    <Button size="sm" data-library-action="reference" onClick={() => referenceTo(library)} disabled={locked}>
                      引用到当前项目
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      data-library-action="export"
                      onClick={() => {
                        downloadJson(`${library.name}-${library.version}.json`, library);
                        toast('success', `已导出 ${library.name}@${library.version}`);
                      }}
                    >
                      导出
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      data-library-action="delete"
                      onClick={() => {
                        if (referenced && confirmDelete !== library.name) {
                          setConfirmDelete(library.name);
                          toast('warning', `「${library.name}」被当前项目引用：再点一次确认删除（项目内 FB / UDT 定义保留，编译会提示 W8003）`);
                          return;
                        }
                        removeInstalledLibrary(library.name);
                        setConfirmDelete(null);
                        toast('success', `已从本地库列表删除 ${library.name}（项目内定义未删除）`);
                      }}
                    >
                      {referenced && confirmDelete === library.name ? '确认删除？' : '删除'}
                    </Button>
                  </div>
                </article>
              );
            })
          )}
        </div>

        <footer className="lm-lib__foot">
          <span>
            库内容（FB 定义 + UDT 定义）在安装时复制进项目，因此删掉库不会让项目变成不可编译；project.libraries 只记录来源与版本，
            编译期用 E8001 / E8002（定义缺失）与 W8001 / W8003（依赖未就绪 / 指纹漂移）明确提示。
          </span>
        </footer>

        {pending ? (
          <div className="lm-lib__conflict" role="alertdialog" aria-modal="true" aria-labelledby="lm-lib-conflict-title" data-library-conflict>
            <div className="lm-lib__conflict-card">
              <h3 className="lm-lib__conflict-title" id="lm-lib-conflict-title">
                库「{pending.library.name}」已存在
              </h3>
              <p className="lm-lib__conflict-text">
                本地已有 v{pending.conflict?.existing.version}（指纹 {pending.conflict?.existing.hash.slice(-8)}），
                待安装 v{pending.library.version}（指纹 {pending.library.hash.slice(-8)}）。
                {pending.conflict?.reason === 'content'
                  ? '版本号相同但内容指纹不同，属于"同名同版本不同内容"。'
                  : '同名不同版本。'}
              </p>
              <ul className="lm-lib__conflict-list">
                <li>覆盖：用待安装内容替换本地库与项目内的同名 FB / UDT。</li>
                <li>
                  另存为新版本：保留内容，用版本号 v
                  {bumpPatch(maxVersion(pending.conflict?.existing.version ?? '0.0.0', pending.library.version))} 安装并记录引用。
                </li>
                <li>取消：不改动任何内容（批量导入的剩余库也不再继续）。</li>
              </ul>
              <div className="lm-lib__conflict-actions">
                <Button size="sm" variant="danger" data-library-conflict-choice="overwrite" onClick={() => resolveConflict('overwrite')}>
                  覆盖
                </Button>
                <Button size="sm" variant="primary" data-library-conflict-choice="new-version" onClick={() => resolveConflict('new-version')}>
                  另存为新版本
                </Button>
                <Button size="sm" variant="ghost" data-library-conflict-choice="cancel" onClick={() => resolveConflict('cancel')}>
                  取消
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 库管理入口：关闭时不挂载 */
export function LibraryDialog() {
  const open = useStoreSelector(libraryStore, (state) => state.open);
  const isMobile = useMediaQuery('(max-width: 899px)');
  if (!open) return null;
  return createPortal(<LibraryPanel isMobile={isMobile} />, document.body);
}

export default LibraryDialog;
