/**
 * 设置页 · 项目 JSON 导入导出（阶段 5）。
 *
 * 入口不依赖顶栏：设置页内直接提供「导出 / 导入」，
 * 导入失败只给可读提示，绝不覆盖当前项目（先解析校验，成功后才 applyProject）。
 */
import { useRef, useState } from 'react';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import { IconDownload, IconUpload } from '../../components/icons';
import { exportProjectJson, PROJECT_FILE_SCHEMA_VERSION, readProjectFile } from '../../project';
import { applyProject, toast } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { formatClock } from '../../utils/time';

interface Feedback {
  tone: 'ok' | 'error';
  message: string;
}

export function ProjectIoSection() {
  const project = useStoreSelector(projectStore, (state) => state.project);
  const lastSavedAt = useStoreSelector(projectStore, (state) => state.lastSavedAt);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const handleExport = () => {
    try {
      const { filename } = exportProjectJson(project);
      setFeedback({ tone: 'ok', message: `已导出 ${filename}（含项目、变量与元数据）` });
    } catch {
      setFeedback({ tone: 'error', message: '导出失败：当前浏览器不支持文件下载' });
    }
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    const result = await readProjectFile(file);
    if (!result.ok) {
      setFeedback({ tone: 'error', message: `导入失败：${result.error}` });
      toast('danger', `导入失败：${result.error}`);
      return;
    }
    applyProject(result.project, 'import');
    const migrated = result.migratedFrom !== undefined ? `，已从 v${result.migratedFrom} 迁移` : '';
    const message = `已导入「${result.project.name}」：${result.project.rungs.length} 个梯级、${result.project.variables.length} 个变量${migrated}`;
    setFeedback({ tone: 'ok', message });
    toast('success', message);
  };

  return (
    <section className="lm-settings__section" aria-labelledby="settings-project-title">
      <header className="lm-settings__section-head">
        <h4 id="settings-project-title">项目 JSON 导入 / 导出</h4>
        <Badge tone="outline">文件格式 v{PROJECT_FILE_SCHEMA_VERSION}</Badge>
      </header>

      <dl className="lm-settings__status">
        <div>
          <dt>当前项目</dt>
          <dd>{project.name}</dd>
        </div>
        <div>
          <dt>规模</dt>
          <dd>
            {project.rungs.length} 个梯级 / {project.variables.length} 个变量
          </dd>
        </div>
        <div>
          <dt>本地保存</dt>
          <dd>{lastSavedAt ? formatClock(lastSavedAt) : '自动保存已开启'}</dd>
        </div>
        <div>
          <dt>可见范围</dt>
          <dd>项目 + 变量 + 元数据（不含强制 / 来源等运行时状态）</dd>
        </div>
      </dl>

      <div className="lm-settings__row">
        <Button size="sm" variant="primary" onClick={handleExport} icon={<IconDownload size={14} />}>
          导出当前项目
        </Button>
        <Button size="sm" onClick={() => inputRef.current?.click()} icon={<IconUpload size={14} />}>
          选择文件导入
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json"
          className="lm-settings__file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            void handleImport(file);
            event.target.value = '';
          }}
        />
      </div>

      {feedback ? (
        <p
          className={`lm-settings__feedback ${feedback.tone === 'ok' ? 'is-ok' : 'is-error'}`}
          role={feedback.tone === 'ok' ? 'status' : 'alert'}
        >
          {feedback.message}
        </p>
      ) : (
        <p className="lm-settings__hint">
          导入支持 v1（扁平文件）、v2（封装文件）与 v3（含地址显示约定）；旧文件自动迁移，地址统一落成规范
          X/Y/M/T/C 形式，界面按顶栏约定显示 I/Q/M 或 X/Y。缺字段自动补默认，未知字段忽略，损坏文件只提示不覆盖当前项目。
        </p>
      )}
    </section>
  );
}

export default ProjectIoSection;
