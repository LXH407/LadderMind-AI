import { listTemplates } from '../../templates';
import { loadTemplate } from '../../store/actions';
import { useStoreSelector } from '../../store/hooks';
import { projectStore } from '../../store/projectStore';
import { uiStore } from '../../store/uiStore';
import Badge from '../../components/common/Badge';
import Button from '../../components/common/Button';
import { IconChevronDown, IconTemplate } from '../../components/icons';

interface TemplateMenuProps {
  compact?: boolean;
}

/** 顶部「示例场景」下拉：切换后由 actions 同步四区 */
export function TemplateMenu({ compact = false }: TemplateMenuProps) {
  const open = useStoreSelector(uiStore, (state) => state.templateMenuOpen);
  const project = useStoreSelector(projectStore, (state) => state.project);
  const templates = listTemplates();
  const currentTemplateId = project.meta.templateId;

  const close = () => uiStore.dispatch({ type: 'ui/setTemplateMenu', open: false });

  return (
    <div className="lm-menu">
      <Button
        size="sm"
        variant={open ? 'primary' : 'secondary'}
        icon={<IconTemplate size={14} />}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => uiStore.dispatch({ type: 'ui/setTemplateMenu', open: !open })}
      >
        {compact ? '示例' : '示例场景'}
        <IconChevronDown size={12} />
      </Button>

      {open ? (
        <>
          <div className="lm-menu__backdrop" onClick={close} aria-hidden="true" />
          <div className="lm-menu__panel" role="menu" aria-label="示例场景">
            <div className="lm-menu__header">切换示例场景会同步刷新梯形图 / 仿真 / Copilot / 变量表</div>
            {templates.map((template) => (
              <button
                key={template.id}
                type="button"
                role="menuitem"
                className={`lm-menu__item${template.id === currentTemplateId ? ' is-active' : ''}`}
                onClick={() => {
                  loadTemplate(template.id);
                  close();
                }}
              >
                <span className="lm-menu__item-head">
                  <span className="lm-menu__item-name">{template.name}</span>
                  {template.isDefault ? <Badge tone="primary">默认</Badge> : null}
                  {template.intentionalErrors ? <Badge tone="danger">反例</Badge> : null}
                </span>
                <span className="lm-menu__item-desc">{template.description}</span>
                <span className="lm-menu__item-meta">{template.category}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

export default TemplateMenu;
