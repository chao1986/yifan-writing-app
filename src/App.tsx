import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDot,
  Database,
  FilePlus2,
  FileStack,
  FolderOpen,
  Library,
  ListChecks,
  LoaderCircle,
  MessageSquareText,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Trash2,
  Sparkles,
  TestTube2,
  SquareTerminal,
  Sun,
  Tag,
  UserRound,
  Undo2,
  RotateCcw,
  WandSparkles,
  X,
} from 'lucide-react';

import './App.css';
import { AppUpdateNotice, AppUpdateSettings } from './components/AppUpdates';
import { desktopApi } from './lib/api';
import { applyEdits, countEssayCharacters, findOccurrence, preserveLineBreaks, readEditableText } from './lib/essayText';
import type { TextEdit } from './lib/essayText';
import { applyLocalEdit, undoLocalEdit } from './lib/localEdits';
import type { LocalEditRound, LocalEditSession } from './lib/localEdits';
import { indentEditableParagraph, indentTextareaParagraph } from './lib/paragraphIndent';
import { captureEditorSelection, restoreEditorSelection } from './lib/editorSelection';
import type { EditorSelection } from './lib/editorSelection';
import type {
  EssayDetail,
  EssaySummary,
  EssayVersionDetail,
  EssayVersionSummary,
  ModelConversationEntry,
  ReviewSuggestion,
  SettingsInput,
  SettingsView,
} from './types';

type Screen = 'library' | 'new' | 'review' | 'settings' | 'conversations';
type ReviewView = 'annotated' | 'preview';
type SuggestionTab = 'local' | 'full';
type ThemeMode = 'light' | 'dark';
type Toast = { tone: 'success' | 'error'; title: string; detail?: string };

const MAX_ESSAY_TAGS = 8;
const MAX_COMMON_TAGS = 20;
const MAX_TAG_CHARACTERS = 10;

function getErrorMessage(error: unknown) {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return '操作失败，请稍后重试。';
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function countOccurrences(text: string, target: string) {
  if (!target) return 0;
  let count = 0;
  let cursor = 0;
  while (cursor <= text.length) {
    const index = text.indexOf(target, cursor);
    if (index < 0) break;
    count += 1;
    cursor = index + target.length;
  }
  return count;
}

function isParagraphIndentShortcut(event: React.KeyboardEvent<HTMLElement>) {
  return (event.key === 'Tab' || event.key === ' ')
    && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
    && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
}

function isDraftSaveShortcut(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
    && event.key.toLowerCase() === 's';
}

function useSaveShortcut(save: () => void | Promise<void>) {
  const saveRef = useRef(save);
  useLayoutEffect(() => { saveRef.current = save; });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isDraftSaveShortcut(event)) return;
      event.preventDefault();
      if (!event.repeat && !event.isComposing && event.keyCode !== 229) void saveRef.current();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);
}

function UnsavedIndicator({ visible }: { visible: boolean }) {
  return visible ? <span className="unsaved-indicator" aria-label="有未保存修改" title="有未保存修改">*</span> : null;
}

function uniqueTags(tags: string[]) {
  const seen = new Set<string>();
  return tags.filter((tag) => {
    const key = tag.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function TagEditor({
  tags,
  commonTags,
  recentTags,
  onChange,
}: {
  tags: string[];
  commonTags: string[];
  recentTags: string[];
  onChange: (tags: string[]) => void;
}) {
  const [input, setInput] = useState('');
  const [message, setMessage] = useState('');
  const selectedKeys = new Set(tags.map((tag) => tag.toLocaleLowerCase()));
  const commonKeys = new Set(commonTags.map((tag) => tag.toLocaleLowerCase()));
  const recent = uniqueTags(recentTags)
    .filter((tag) => !commonKeys.has(tag.toLocaleLowerCase()) && !selectedKeys.has(tag.toLocaleLowerCase()))
    .slice(0, 12);

  const remove = (tag: string) => {
    onChange(tags.filter((current) => current !== tag));
    setMessage('');
  };

  const add = (raw: string) => {
    const candidates = raw
      .split(/[，,、\n]+/)
      .map((tag) => tag.trim().replace(/^#+/, '').trim())
      .filter(Boolean);
    if (!candidates.length) return;
    const next = [...tags];
    for (const candidate of candidates) {
      if (candidate.length > MAX_TAG_CHARACTERS) {
        setMessage(`单个标签最多 ${MAX_TAG_CHARACTERS} 个字符`);
        return;
      }
      if (next.some((tag) => tag.toLocaleLowerCase() === candidate.toLocaleLowerCase())) continue;
      if (next.length >= MAX_ESSAY_TAGS) {
        setMessage(`每篇作文最多添加 ${MAX_ESSAY_TAGS} 个标签`);
        return;
      }
      next.push(candidate);
    }
    onChange(next);
    setInput('');
    setMessage('');
  };

  const toggleCommon = (tag: string) => {
    if (selectedKeys.has(tag.toLocaleLowerCase())) remove(tag);
    else add(tag);
  };

  return (
    <div className="tag-editor">
      <div className="tag-group">
        <small>常用标签</small>
        <div className="tag-chip-row">
          {commonTags.map((tag) => (
            <button type="button" key={tag} className={`tag-chip ${selectedKeys.has(tag.toLocaleLowerCase()) ? 'is-selected' : ''}`} onClick={() => toggleCommon(tag)}>
              {selectedKeys.has(tag.toLocaleLowerCase()) ? <Check /> : <Plus />}{tag}
            </button>
          ))}
          {!commonTags.length ? <span className="empty-tag-hint">可在设置中添加常用标签</span> : null}
        </div>
      </div>
      {recent.length ? (
        <div className="tag-group">
          <small>最近使用</small>
          <div className="tag-chip-row">
            {recent.map((tag) => <button type="button" key={tag} className="tag-chip" onClick={() => add(tag)}><Plus />{tag}</button>)}
          </div>
        </div>
      ) : null}
      <div className="tag-group">
        <small>已添加</small>
        <div className="selected-tags">
          {tags.map((tag) => <button type="button" key={tag} className="selected-tag" onClick={() => remove(tag)}>{tag}<X /></button>)}
          {!tags.length ? <span>暂未添加标签</span> : null}
        </div>
      </div>
      <div className="tag-input-row">
        <input
          value={input}
          maxLength={MAX_TAG_CHARACTERS}
          onChange={(event) => { setInput(event.target.value); setMessage(''); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
              event.preventDefault();
              add(input);
            }
          }}
          placeholder="输入自定义标签"
        />
        <button type="button" aria-label="添加标签" disabled={!input.trim()} onClick={() => add(input)}><Plus /></button>
      </div>
      {message ? <span className="tag-message">{message}</span> : null}
    </div>
  );
}

function CommonTagsEditor({
  tags,
  onChange,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const [input, setInput] = useState('');
  const [message, setMessage] = useState('');

  const add = (raw: string) => {
    const candidates = raw
      .split(/[，,、\n]+/)
      .map((tag) => tag.trim().replace(/^#+/, '').trim())
      .filter(Boolean);
    if (!candidates.length) return;
    const next = [...tags];
    for (const candidate of candidates) {
      if (candidate.length > MAX_TAG_CHARACTERS) {
        setMessage(`单个标签最多 ${MAX_TAG_CHARACTERS} 个字符`);
        return;
      }
      if (next.some((tag) => tag.toLocaleLowerCase() === candidate.toLocaleLowerCase())) continue;
      if (next.length >= MAX_COMMON_TAGS) {
        setMessage(`最多设置 ${MAX_COMMON_TAGS} 个常用标签`);
        return;
      }
      next.push(candidate);
    }
    onChange(next);
    setInput('');
    setMessage('');
  };

  return (
    <div className="common-tags-editor">
      <div className="selected-tags common-tag-list">
        {tags.map((tag) => (
          <button
            type="button"
            key={tag}
            className="selected-tag"
            title={`删除 ${tag}`}
            onClick={() => { onChange(tags.filter((current) => current !== tag)); setMessage(''); }}
          >
            {tag}<X />
          </button>
        ))}
        {!tags.length ? <span>暂无常用标签，新建作文时仍可手动输入标签。</span> : null}
      </div>
      <div className="common-tag-input">
        <input
          value={input}
          maxLength={MAX_TAG_CHARACTERS}
          onChange={(event) => { setInput(event.target.value); setMessage(''); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
              event.preventDefault();
              add(input);
            }
          }}
          placeholder="输入标签后按回车，例如：小说"
        />
        <button type="button" disabled={!input.trim()} onClick={() => add(input)}><Plus /> 添加</button>
      </div>
      <small className={message ? 'tag-message' : 'field-note'}>
        {message || `点击标签右侧 × 可删除；最多 ${MAX_COMMON_TAGS} 个，每个不超过 ${MAX_TAG_CHARACTERS} 个字符。`}
      </small>
    </div>
  );
}

function isLocalSuggestion(suggestion: ReviewSuggestion) {
  return suggestion.id.startsWith('local-') || suggestion.kind === '局部修改';
}

function findMatches(content: string, suggestions: ReviewSuggestion[]) {
  const candidates = suggestions
    .filter((suggestion) => suggestion.status !== 'accepted')
    .map((suggestion) => ({
      suggestion,
      index: findOccurrence(content, suggestion.original, suggestion.occurrence),
    }))
    .filter((match) => match.index >= 0)
    .sort((left, right) => left.index - right.index);

  const matches: typeof candidates = [];
  let cursor = 0;
  for (const match of candidates) {
    if (match.index < cursor) continue;
    matches.push(match);
    cursor = match.index + match.suggestion.original.length;
  }
  return matches;
}

const AnnotatedArticle = memo(function AnnotatedArticle({
  content,
  suggestions,
  showAnnotations,
  activeId,
  onSelect,
}: {
  content: string;
  suggestions: ReviewSuggestion[];
  showAnnotations: boolean;
  activeId: string;
  onSelect: (id: string) => void;
}) {
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  (showAnnotations ? findMatches(content, suggestions) : []).forEach(({ suggestion, index }) => {
    nodes.push(content.slice(cursor, index));
    nodes.push(
      <button
        type="button"
        key={suggestion.id}
        className={`review-mark kind-${suggestion.kind} is-${suggestion.status} ${activeId === suggestion.id ? 'is-active' : ''}`}
        onClick={() => onSelect(suggestion.id)}
      >
        {suggestion.original}
      </button>,
    );
    cursor = index + suggestion.original.length;
  });
  nodes.push(content.slice(cursor));
  return <>{nodes}{/[\r\n]$/.test(content) ? <br data-editor-tail="" /> : null}</>;
});

function Sidebar({
  screen,
  settings,
  collapsed,
  onToggle,
  onNavigate,
}: {
  screen: Screen;
  settings: SettingsView;
  collapsed: boolean;
  onToggle: () => void;
  onNavigate: (screen: Screen) => void;
}) {
  return (
    <aside className={`sidebar ${collapsed ? 'is-collapsed' : ''}`}>
      <button
        type="button"
        className="sidebar-toggle"
        aria-label={collapsed ? '展开侧边功能栏' : '折叠侧边功能栏'}
        aria-expanded={!collapsed}
        title={collapsed ? '展开功能栏' : '折叠功能栏'}
        onClick={onToggle}
      >
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </button>
      <div className="brand-block">
        <div className="brand-mark">文</div>
        <div className="brand-copy">
          <strong>一凡文库</strong>
        </div>
      </div>

      <nav className="side-nav" aria-label="主导航">
        <button
          type="button"
          className={screen === 'library' || screen === 'new' ? 'is-active' : ''}
          title={collapsed ? '一凡文库' : undefined}
          onClick={() => onNavigate('library')}
        >
          <Library /> <span className="nav-label">一凡文库</span>
        </button>
        <button
          type="button"
          className={screen === 'settings' ? 'is-active' : ''}
          title={collapsed ? '设置' : undefined}
          onClick={() => onNavigate('settings')}
        >
          <Settings /> <span className="nav-label">设置</span>
        </button>
      </nav>

      <div className="sidebar-spacer" />
      <div className="local-card" title={collapsed ? `本地资料库：${settings.libraryPath}` : undefined}>
        <div className="local-card-title">
          <Database /> 本地资料库
          <i />
        </div>
        <span title={settings.libraryPath}>{settings.libraryPath}</span>
        <small>{settings.hasApiKey ? '模型密钥已安全保存' : '尚未配置模型密钥'}</small>
      </div>
    </aside>
  );
}

function LibraryScreen({
  essays,
  commonTags,
  availableTags,
  selectedTags,
  query,
  loading,
  onQueryChange,
  onTagsChange,
  onCreate,
  onOpen,
  onConversations,
  onDeleted,
  notify,
}: {
  essays: EssaySummary[];
  commonTags: string[];
  availableTags: string[];
  selectedTags: string[];
  query: string;
  loading: boolean;
  onQueryChange: (value: string) => void;
  onTagsChange: (tags: string[]) => void;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onConversations: (essay: EssaySummary) => void;
  onDeleted: (id: string) => void;
  notify: (toast: Toast) => void;
}) {
  const [pendingDelete, setPendingDelete] = useState<EssaySummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [tagFilterOpen, setTagFilterOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const tagFilterRef = useRef<HTMLDivElement>(null);
  const normalizedTagQuery = tagQuery.trim().toLocaleLowerCase();
  const commonKeys = new Set(commonTags.map((tag) => tag.toLocaleLowerCase()));
  const commonFilterTags = commonTags.filter((tag) => tag.toLocaleLowerCase().includes(normalizedTagQuery));
  const personalFilterTags = uniqueTags(availableTags).filter((tag) =>
    !commonKeys.has(tag.toLocaleLowerCase()) && tag.toLocaleLowerCase().includes(normalizedTagQuery),
  );

  useEffect(() => {
    if (!tagFilterOpen) return;
    const close = (event: MouseEvent) => {
      if (!tagFilterRef.current?.contains(event.target as Node)) setTagFilterOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTagFilterOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [tagFilterOpen]);

  const toggleFilterTag = (tag: string) => {
    onTagsChange(selectedTags.includes(tag)
      ? selectedTags.filter((current) => current !== tag)
      : [...selectedTags, tag]);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await desktopApi.deleteEssay(pendingDelete.id);
      notify({ tone: 'success', title: '作文已删除', detail: pendingDelete.title });
      onDeleted(pendingDelete.id);
      setPendingDelete(null);
    } catch (error) {
      notify({ tone: 'error', title: '删除失败', detail: getErrorMessage(error) });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="page catalog-page">
      <header className="page-heading">
        <div>
          <h1>一凡文库</h1>
          <p>所有作文、批改记录与定稿都保存在你的电脑上。</p>
        </div>
        <button type="button" className="button primary" onClick={onCreate}>
          <FilePlus2 /> 新建作文
        </button>
      </header>

      <div className="search-panel">
        <Search />
        <input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="搜索题目、要求或正文关键词"
        />
        {loading ? <LoaderCircle className="spin" /> : <kbd>⌘ K</kbd>}
        <div className="tag-filter" ref={tagFilterRef}>
          <button type="button" className={`tag-filter-trigger ${selectedTags.length ? 'is-active' : ''}`} onClick={() => setTagFilterOpen((current) => !current)}>
            <Tag />标签{selectedTags.length ? <i>{selectedTags.length}</i> : null}<ChevronDown />
          </button>
          {tagFilterOpen ? (
            <div className="tag-filter-popover panel">
              <div className="tag-filter-search"><Search /><input value={tagQuery} onChange={(event) => setTagQuery(event.target.value)} placeholder="搜索标签" /></div>
              <div className="tag-filter-options">
                {commonFilterTags.length ? <small>常用</small> : null}
                {commonFilterTags.length ? <div>{commonFilterTags.map((tag) => (
                  <button type="button" key={tag} className={selectedTags.includes(tag) ? 'is-selected' : ''} onClick={() => toggleFilterTag(tag)}>
                    {selectedTags.includes(tag) ? <Check /> : <Plus />}{tag}
                  </button>
                ))}</div> : null}
                {personalFilterTags.length ? <small>我的标签</small> : null}
                {personalFilterTags.length ? <div>{personalFilterTags.map((tag) => (
                  <button type="button" key={tag} className={selectedTags.includes(tag) ? 'is-selected' : ''} onClick={() => toggleFilterTag(tag)}>
                    {selectedTags.includes(tag) ? <Check /> : <Plus />}{tag}
                  </button>
                ))}</div> : null}
                {!commonFilterTags.length && !personalFilterTags.length ? <span>没有找到标签</span> : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {selectedTags.length ? (
        <div className="active-tag-filters">
          <span>同时包含</span>
          {selectedTags.map((tag) => <button type="button" key={tag} onClick={() => toggleFilterTag(tag)}>{tag}<X /></button>)}
          <button type="button" className="clear-tag-filters" onClick={() => onTagsChange([])}>清除</button>
        </div>
      ) : null}

      <div className="essay-table">
        <div className="essay-table-head">
          <span>作文</span>
          <span>版本</span>
          <span>状态</span>
          <span>更新时间</span>
          <span>模型交互</span>
          <span />
          <span />
        </div>
        {essays.length ? (
          essays.map((essay, index) => (
            <div
              className="essay-row"
              key={essay.id}
              role="link"
              tabIndex={0}
              onClick={() => onOpen(essay.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(essay.id);
              }}
            >
              <div className="essay-main">
                <i>{String(index + 1).padStart(2, '0')}</i>
                <div>
                  <strong>{essay.title}</strong>
                  <span>{essay.excerpt || essay.requirements}</span>
                  {essay.tags.length ? (
                    <div className="essay-tags">
                      {essay.tags.slice(0, 3).map((tag) => (
                        <button type="button" key={tag} onClick={(event) => { event.stopPropagation(); if (!selectedTags.includes(tag)) onTagsChange([...selectedTags, tag]); }}>{tag}</button>
                      ))}
                      {essay.tags.length > 3 ? <i>+{essay.tags.length - 3}</i> : null}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="table-meta">
                <FileStack /> {essay.currentVersion ? `${essay.currentVersion} 稿` : '草稿'}
              </div>
              <div className={`status-chip ${essay.status === '已定稿' ? 'is-final' : ''}`}>
                {essay.status === '已定稿' ? <CheckCircle2 /> : <CircleDot />}
                {essay.status}
              </div>
              <time>{formatDate(essay.updatedAt)}</time>
              <button
                type="button"
                className="row-conversations"
                onClick={(event) => {
                  event.stopPropagation();
                  onConversations(essay);
                }}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <MessageSquareText /> 对话记录
              </button>
              <button
                type="button"
                className="row-delete"
                aria-label={`删除作文：${essay.title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setPendingDelete(essay);
                }}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <Trash2 />
              </button>
              <ChevronRight className="row-arrow" />
            </div>
          ))
        ) : (
          <div className="empty-state">
            <Archive />
            <strong>{query || selectedTags.length ? '没有找到相关作文' : '本地文库还是空的'}</strong>
            <span>{query || selectedTags.length ? '调整关键词或标签条件试试。' : '新建第一篇作文，开始本地批改。'}</span>
          </div>
        )}
      </div>

      {pendingDelete ? (
        <div className="confirm-backdrop" role="presentation" onClick={() => { if (!deleting) setPendingDelete(null); }}>
          <div
            className="confirm-dialog panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-essay-title"
            onClick={(event) => event.stopPropagation()}
          >
            <strong id="delete-essay-title">删除这篇作文？</strong>
            <p>「{pendingDelete.title}」的全部稿件、批改记录和定稿会从本地文库删除，无法恢复。</p>
            <div className="confirm-actions">
              <button type="button" className="button secondary" disabled={deleting} onClick={() => setPendingDelete(null)}>
                取消
              </button>
              <button type="button" className="button danger" disabled={deleting} onClick={() => void confirmDelete()}>
                {deleting ? <LoaderCircle className="spin" /> : <Trash2 />} 删除
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function NewEssayScreen({
  canReview,
  commonTags,
  availableTags,
  onSaved,
  onReview,
  onNeedSettings,
  notify,
}: {
  canReview: boolean;
  commonTags: string[];
  availableTags: string[];
  onSaved: () => void;
  onReview: (detail: EssayDetail) => void;
  onNeedSettings: () => void;
  notify: (toast: Toast) => void;
}) {
  const [essayId, setEssayId] = useState<string>();
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [requirements, setRequirements] = useState('');
  const [reviewPrompt, setReviewPrompt] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState<'save' | 'review' | null>(null);
  const draft = { title, tags, requirements, reviewPrompt, content };
  const [savedDraft, setSavedDraft] = useState(() => JSON.stringify(draft));
  const hasUnsavedChanges = JSON.stringify(draft) !== savedDraft;

  const save = async () => {
    if (busy) return;
    if (!title.trim() || !content.trim()) {
      notify({ tone: 'error', title: '请先填写作文题目和正文' });
      return;
    }
    setBusy('save');
    try {
      const detail = await desktopApi.saveNewDraft({
        essayId,
        ...draft,
      });
      setEssayId(detail.metadata.id);
      setSavedDraft(JSON.stringify(draft));
      notify({ tone: 'success', title: '草稿已保存到本地' });
      onSaved();
    } catch (error) {
      notify({ tone: 'error', title: '保存失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  useSaveShortcut(save);

  const review = async () => {
    if (!canReview) {
      notify({ tone: 'error', title: '请先配置模型和 API Key' });
      onNeedSettings();
      return;
    }
    setBusy('review');
    try {
      const saved = await desktopApi.saveNewDraft({
        essayId,
        ...draft,
      });
      setEssayId(saved.metadata.id);
      setSavedDraft(JSON.stringify(draft));
      const reviewed = await desktopApi.reviewEssay({
        essayId: saved.metadata.id,
        title,
        content,
        version: saved.metadata.currentVersion,
        suggestions: saved.suggestions,
      });
      onReview(reviewed);
      notify({ tone: 'success', title: '全文批改完成' });
    } catch (error) {
      notify({ tone: 'error', title: 'AI 批改失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="page compose-page">
      <header className="page-heading compact">
        <div>
          <h1>新建作文<UnsavedIndicator visible={hasUnsavedChanges} /></h1>
          <p>输入题目、作文要求和这篇的批改提示词。草稿将保存为 Markdown 文件。</p>
        </div>
        <div className="word-count">{countEssayCharacters(content)} 字</div>
      </header>

      <div className="compose-grid">
        <div className="prompt-panel panel">
          <label>
            <span>作文题目</span>
            <input disabled={Boolean(essayId)} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="输入作文题目" />
          </label>
          <label>
            <span>作文要求</span>
            <textarea
              disabled={Boolean(essayId)}
              value={requirements}
              onChange={(event) => setRequirements(event.target.value)}
              placeholder="输入材料、写作要求或字数限制"
            />
          </label>
          <label>
            <span>这篇的批改提示词</span>
            <textarea
              disabled={Boolean(essayId)}
              value={reviewPrompt}
              onChange={(event) => setReviewPrompt(event.target.value)}
              placeholder="只对这篇作文生效。例如：重点改细节，保留原来的立意"
            />
          </label>
          <div className="compose-tag-field">
            <span>作文标签</span>
            <TagEditor tags={tags} commonTags={commonTags} recentTags={availableTags} onChange={setTags} />
          </div>
          <div className="privacy-note">
            <ShieldCheck />
            <span>作文文件保存在本地。点击 AI 批改时，会连同写作要求、本篇批改提示词、当前正文和此前修改历程一起发送。</span>
          </div>
        </div>

        <div className="editor-panel panel">
          <div className="panel-head">
            <div>
              <strong>作文正文</strong>
            </div>
          </div>
          <textarea
            className="essay-editor"
            aria-label="作文正文"
            aria-keyshortcuts="Control+s Meta+s"
            value={content}
            onChange={(event) => setContent(event.target.value)}
            onKeyDown={(event) => {
              if (!isParagraphIndentShortcut(event)) return;
              const next = indentTextareaParagraph(event.currentTarget, event.key);
              if (next === null) return;
              event.preventDefault();
              setContent(next);
            }}
            placeholder="在这里输入作文正文……"
          />
          <div className="editor-actions">
            <button
              type="button"
              className="button secondary"
              title="保存草稿（Ctrl+S / ⌘S）"
              disabled={Boolean(busy) || !title.trim() || !content.trim()}
              onClick={save}
            >
              {busy === 'save' ? <LoaderCircle className="spin" /> : <Save />}
              保存草稿
            </button>
            <button
              type="button"
              className="button primary"
              disabled={Boolean(busy) || !title.trim() || !content.trim()}
              onClick={review}
            >
              {busy === 'review' ? <LoaderCircle className="spin" /> : <WandSparkles />}
              {busy === 'review' ? 'AI 正在批改' : 'AI 开始批改'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

function ReviewScreen({
  initial,
  initialSaved,
  commonTags,
  availableTags,
  onBack,
  onTagsChanged,
  notify,
}: {
  initial: EssayDetail;
  initialSaved: boolean;
  commonTags: string[];
  availableTags: string[];
  onBack: () => void;
  onTagsChanged: () => void;
  notify: (toast: Toast) => void;
}) {
  const [detail, setDetail] = useState(initial);
  const [content, setContent] = useState(initial.content);
  const [editingWordCount, setEditingWordCount] = useState<{ source: string; count: number } | null>(null);
  const [suggestions, setSuggestions] = useState(() => initial.suggestions.filter((item) => !isLocalSuggestion(item)));
  const [localSessions, setLocalSessions] = useState<LocalEditSession[]>([]);
  const [activeLocalSessionId, setActiveLocalSessionId] = useState('');
  const [localSelectionExpanded, setLocalSelectionExpanded] = useState(true);
  const [suggestionTab, setSuggestionTab] = useState<SuggestionTab>('full');
  const [view, setView] = useState<ReviewView>(
    initial.metadata.status === '已定稿' ? 'preview' : 'annotated',
  );
  const [activeId, setActiveId] = useState(initial.suggestions[0]?.id ?? '');
  const [saved, setSaved] = useState(initialSaved);
  const [versions, setVersions] = useState<EssayVersionSummary[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(true);
  const [viewedVersion, setViewedVersion] = useState<EssayVersionDetail | null>(null);
  const [localInstruction, setLocalInstruction] = useState('');
  const [fullSuggestionExpansion, setFullSuggestionExpansion] = useState<Map<string, boolean>>(() => new Map());
  const [hiddenFullSuggestions, setHiddenFullSuggestions] = useState<Set<string>>(() => new Set(
    initial.suggestions.filter((item) => !isLocalSuggestion(item) && item.status !== 'pending')
      .map((item) => `draft:${initial.metadata.currentVersion}:${item.id}`),
  ));
  const [versionsCollapsed, setVersionsCollapsed] = useState(false);
  const [editingTags, setEditingTags] = useState(false);
  const [draftTags, setDraftTags] = useState(initial.metadata.tags);
  const [savingTags, setSavingTags] = useState(false);
  const localConversationRef = useRef<HTMLDivElement>(null);
  const localSequenceRef = useRef(0);
  const localInstructionRef = useRef<HTMLTextAreaElement>(null);
  const localInstructionComposingRef = useRef(false);
  const localRequestPendingRef = useRef(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const pendingEditorSelectionRef = useRef<EditorSelection | null>(null);
  const editorInputRevisionRef = useRef(0);
  const editorDirtyRef = useRef(false);
  const suggestionStatusesRef = useRef(
    new Map(initial.suggestions.map((suggestion) => [suggestion.id, suggestion.status])),
  );
  const [busy, setBusy] = useState<'save' | 'review' | 'final' | 'local' | 'new-version' | 'restore' | 'version' | 'print' | null>(null);
  const isFinal = detail.metadata.status === '已定稿';
  const requirements = detail.metadata.requirements;
  const reviewPrompt = detail.metadata.reviewPrompt ?? '';
  const isViewingHistory = Boolean(viewedVersion);
  const editorLocked = isFinal || isViewingHistory || busy === 'review' || busy === 'new-version' || busy === 'final';
  const visibleContent = isViewingHistory ? viewedVersion!.content : content;
  const visibleSuggestions = isViewingHistory ? viewedVersion!.suggestions : suggestions;
  const visibleVersion = isViewingHistory ? viewedVersion!.version : detail.metadata.currentVersion;
  const visibleSuggestionScope = isViewingHistory ? 'snapshot' : 'draft';
  const hasPendingFullSuggestions = suggestions.some((item) => !isLocalSuggestion(item) && item.status === 'pending');
  const hasVisiblePendingFullSuggestions = visibleSuggestions.some((item) => !isLocalSuggestion(item) && item.status === 'pending');
  const fullSuggestions = useMemo(
    () => visibleSuggestions.filter((suggestion) => !isLocalSuggestion(suggestion)
      && hasVisiblePendingFullSuggestions
      && !hiddenFullSuggestions.has(`${visibleSuggestionScope}:${visibleVersion}:${suggestion.id}`)),
    [visibleSuggestions, visibleVersion, visibleSuggestionScope, hasVisiblePendingFullSuggestions, hiddenFullSuggestions],
  );
  const hasCompletedFullSuggestions = visibleSuggestions.some((suggestion) => !isLocalSuggestion(suggestion)
    && suggestion.status !== 'pending');
  const activeLocalSession = localSessions.find((session) => session.id === activeLocalSessionId);
  const selectedText = activeLocalSession?.text ?? '';
  const localSessionIsCurrent = Boolean(activeLocalSession
    && activeLocalSession.version === detail.metadata.currentVersion && activeLocalSession.document === content);
  const localRoundCount = localSessions.reduce((total, session) => total + session.rounds.length, 0);
  const visibleWordCount = view === 'annotated' && !isViewingHistory && editingWordCount?.source === content
    ? editingWordCount.count
    : countEssayCharacters(visibleContent);

  useLayoutEffect(() => {
    const bookmark = pendingEditorSelectionRef.current;
    if (!bookmark) return;
    pendingEditorSelectionRef.current = null;
    const editor = editorRef.current;
    if (!editor || isFinal || isViewingHistory) return;
    if (document.activeElement !== editor && document.activeElement !== document.body) return;
    restoreEditorSelection(editor, bookmark);
  });

  const refreshVersions = useCallback(async () => {
    setVersionsLoading(true);
    try {
      setVersions(await desktopApi.listEssayVersions(detail.metadata.id));
    } catch (error) {
      notify({ tone: 'error', title: '版本列表加载失败', detail: getErrorMessage(error) });
    } finally {
      setVersionsLoading(false);
    }
  }, [detail.metadata.id, notify]);

  useEffect(() => {
    void refreshVersions();
  }, [detail.metadata.currentVersion, refreshVersions]);

  useEffect(() => {
    suggestionStatusesRef.current = new Map(
      suggestions.map((suggestion) => [suggestion.id, suggestion.status]),
    );
  }, [suggestions]);

  const saveTags = async () => {
    setSavingTags(true);
    try {
      const updated = await desktopApi.updateEssayTags(detail.metadata.id, draftTags);
      setDetail(updated);
      setDraftTags(updated.metadata.tags);
      setEditingTags(false);
      onTagsChanged();
      notify({ tone: 'success', title: '标签已更新' });
    } catch (error) {
      notify({ tone: 'error', title: '标签保存失败', detail: getErrorMessage(error) });
    } finally {
      setSavingTags(false);
    }
  };

  useEffect(() => {
    if (suggestionTab !== 'local' || view !== 'annotated') return;
    const list = localConversationRef.current;
    list?.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  }, [localSessions, suggestionTab, view, isViewingHistory]);

  useEffect(() => {
    const input = localInstructionRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [localInstruction, suggestionTab, view, isViewingHistory]);

  const selectSuggestion = useCallback((id: string) => {
    const suggestion = visibleSuggestions.find((item) => item.id === id);
    if (!suggestion) return;
    if ((isLocalSuggestion(suggestion) ? 'local' : 'full') !== suggestionTab) return;
    setActiveId(id);
  }, [visibleSuggestions, suggestionTab]);

  const collapseFullSuggestions = (ids: string[]) => {
    setFullSuggestionExpansion((current) => {
      const next = new Map(current);
      ids.forEach((id) => next.set(`draft:${detail.metadata.currentVersion}:${id}`, false));
      return next;
    });
  };

  const hideSavedFullSuggestions = (items: ReviewSuggestion[], version: number, snapshot = false) => {
    setHiddenFullSuggestions((current) => new Set([
      ...current,
      ...items.filter((item) => !isLocalSuggestion(item) && item.status !== 'pending')
        .map((item) => `${snapshot ? 'snapshot' : 'draft'}:${version}:${item.id}`),
    ]));
  };

  const clearLocalEdit = () => {
    setActiveLocalSessionId('');
    setLocalSelectionExpanded(true);
    setLocalInstruction('');
  };

  const readCurrentDraft = () => {
    if (isViewingHistory || isFinal || !editorDirtyRef.current || !editorRef.current) return content;
    const next = readEditableText(editorRef.current);
    editorDirtyRef.current = false;
    setEditingWordCount(null);
    if (next !== content) {
      setContent(next);
      setSaved(false);
    }
    return next;
  };

  const applyLocalReply = (session: LocalEditSession, round: LocalEditRound) => {
    if (isFinal || isViewingHistory || busy) return;
    const undoing = session.appliedRoundId === round.id;
    try {
      if (session.version !== detail.metadata.currentVersion) {
        throw new Error('这条回复对应其他作文版本，请在当前版本重新选择文字。');
      }
      const currentContent = readCurrentDraft();
      const result = undoing ? undoLocalEdit(currentContent, session) : applyLocalEdit(currentContent, session, round);
      setContent(result.text);
      setLocalSessions((current) => current.map((item) => item.id === session.id ? result.session : item));
      setActiveLocalSessionId(session.id);
      setLocalSelectionExpanded(false);
      setSaved(false);
      notify({ tone: 'success', title: undoing ? '已撤销本次替换' : '已替换选中原文' });
    } catch (error) {
      notify({ tone: 'error', title: undoing ? '暂未撤销替换' : '暂未替换原文', detail: getErrorMessage(error) });
    }
  };

  const updateSuggestion = (id: string, nextStatus: 'accepted' | 'ignored') => {
    if (busy || isFinal || isViewingHistory) return;
    const suggestion = suggestions.find((item) => item.id === id);
    if (!suggestion) return;
    const currentStatus = suggestionStatusesRef.current.get(id) ?? suggestion.status;
    if (currentStatus === nextStatus) return;
    let replacement = suggestion.replacement;
    if (nextStatus === 'accepted') {
      try {
        replacement = preserveLineBreaks(suggestion.original, replacement);
      } catch (error) {
        notify({ tone: 'error', title: '暂未应用这条建议', detail: getErrorMessage(error) });
        return;
      }
    }
    suggestionStatusesRef.current.set(id, nextStatus);

    const currentContent = readCurrentDraft();
    let appliedOccurrence = suggestion.appliedOccurrence;
    if (nextStatus === 'accepted') {
      const result = applyEdits(currentContent, [
        { id, target: suggestion.original, replacement, occurrence: suggestion.occurrence },
      ]);
      appliedOccurrence = result.applied.find((item) => item.id === id)?.occurrence;
      setContent(result.text);
    } else if (currentStatus === 'accepted') {
      const result = applyEdits(currentContent, [
        {
          id,
          target: suggestion.replacement,
          replacement: suggestion.original,
          occurrence: suggestion.appliedOccurrence ?? 0,
        },
      ]);
      appliedOccurrence = undefined;
      setContent(result.text);
    }
    setSuggestions((current) =>
      current.map((item) =>
        item.id === id ? { ...item, replacement, appliedOccurrence, status: nextStatus } : item,
      ),
    );
    setActiveId(id);
    if (!isLocalSuggestion(suggestion)) collapseFullSuggestions([id]);
    setSaved(false);
  };

  const acceptAll = () => {
    if (isFinal || isViewingHistory) return;
    const targetIds = new Set(fullSuggestions.map((suggestion) => suggestion.id));
    const statuses = suggestionStatusesRef.current;
    const transitions = suggestions.map((suggestion) => ({
      suggestion,
      status: statuses.get(suggestion.id) ?? suggestion.status,
    }));
    collapseFullSuggestions(transitions
      .filter(({ suggestion, status }) => targetIds.has(suggestion.id) && status === 'accepted')
      .map(({ suggestion }) => suggestion.id));
    if (transitions.filter(({ suggestion }) => targetIds.has(suggestion.id)).every(({ status }) => status === 'accepted')) return;

    // One suggestion that reflows the paragraphs must not block the rest.
    const edits: TextEdit[] = [];
    const rewritten = new Map<string, string>();
    let reflowed = 0;
    transitions.forEach(({ suggestion, status }) => {
      if (!targetIds.has(suggestion.id) || status === 'accepted') return;
      let replacement: string;
      try {
        replacement = preserveLineBreaks(suggestion.original, suggestion.replacement);
      } catch {
        reflowed += 1;
        return;
      }
      rewritten.set(suggestion.id, replacement);
      edits.push({
        id: suggestion.id,
        target: suggestion.original,
        replacement,
        occurrence: suggestion.occurrence,
      });
    });

    const result = applyEdits(readCurrentDraft(), edits);
    const landed = new Map(result.applied.map(({ id, occurrence }) => [id, occurrence]));
    setContent(result.text);
    setSuggestions(
      transitions.map(({ suggestion, status }) => {
        if (!targetIds.has(suggestion.id) || status === 'accepted') return suggestion;
        // Only the edits that actually reached the text may claim to be accepted,
        // otherwise undo would later look for a replacement that is not there.
        if (!landed.has(suggestion.id)) return suggestion;
        statuses.set(suggestion.id, 'accepted');
        return {
          ...suggestion,
          replacement: rewritten.get(suggestion.id) ?? suggestion.replacement,
          appliedOccurrence: landed.get(suggestion.id),
          status: 'accepted' as const,
        };
      }),
    );
    collapseFullSuggestions(result.applied.map(({ id }) => id));
    setSaved(false);
    const skipped = edits.length - result.applied.length + reflowed;
    if (skipped > 0) {
      notify({
        tone: 'error',
        title: `${skipped} 条建议未能应用`,
        detail: reflowed > 0
          ? '这些建议改变了原文的段落或换行数量，请逐条查看后手动处理。'
          : '这些建议与已接受的修改位置重叠，请逐条查看后手动处理。',
      });
    }
  };

  const ignoreAll = () => {
    if (isFinal || isViewingHistory) return;
    const targetIds = new Set(fullSuggestions.map((suggestion) => suggestion.id));
    const statuses = suggestionStatusesRef.current;
    const transitions = suggestions.filter((suggestion) => targetIds.has(suggestion.id)).map((suggestion) => ({
      suggestion,
      status: statuses.get(suggestion.id) ?? suggestion.status,
    }));
    collapseFullSuggestions(transitions.map(({ suggestion }) => suggestion.id));
    if (transitions.every(({ status }) => status === 'ignored')) return;
    transitions.forEach(({ suggestion }) => statuses.set(suggestion.id, 'ignored'));
    const edits: TextEdit[] = transitions
      .filter(({ status }) => status === 'accepted')
      .map(({ suggestion }) => ({
        id: suggestion.id,
        target: suggestion.replacement,
        replacement: suggestion.original,
        occurrence: suggestion.appliedOccurrence ?? 0,
      }));
    const result = applyEdits(readCurrentDraft(), edits);
    setContent(result.text);
    setSuggestions((current) =>
      current.map((item) => !targetIds.has(item.id) ? item : { ...item, appliedOccurrence: undefined, status: 'ignored' }),
    );
    setSaved(false);
  };

  const toggleResolvedSuggestion = (id: string) => {
    const suggestion = visibleSuggestions.find((item) => item.id === id);
    if (!suggestion) return;
    setFullSuggestionExpansion((current) => {
      const next = new Map(current);
      const key = `${visibleSuggestionScope}:${visibleVersion}:${id}`;
      const expanded = current.get(key) ?? suggestion.status === 'pending';
      next.set(key, !expanded);
      return next;
    });
  };

  const captureSelection = (container: HTMLElement) => {
    if (isFinal || isViewingHistory || busy === 'local') return;
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return;
    const next = selection.toString().trim();
    if (!next || !content.includes(next)) return;
    const prefixRange = range.cloneRange();
    prefixRange.selectNodeContents(container);
    prefixRange.setEnd(range.startContainer, range.startOffset);
    const occurrence = countOccurrences(prefixRange.toString(), next);
    const existing = localSessions.find((session) => session.version === detail.metadata.currentVersion
      && session.text === next && session.occurrence === occurrence && session.document === content);
    if (existing) {
      if (existing.id !== activeLocalSessionId) setLocalSelectionExpanded(true);
      setActiveLocalSessionId(existing.id);
      return;
    }
    const offset = findOccurrence(content, next, occurrence);
    if (offset < 0) return;
    const id = `selection-${++localSequenceRef.current}`;
    setLocalSessions((current) => [...current.filter((session) => session.rounds.length > 0), {
      id,
      version: detail.metadata.currentVersion,
      original: next,
      text: next,
      offset,
      occurrence,
      document: content,
      draftText: next,
      rounds: [],
    }]);
    setActiveLocalSessionId(id);
    setLocalSelectionExpanded(true);
  };

  const requestLocalEdit = async () => {
    if (!activeLocalSession || !localInstruction.trim() || isFinal || isViewingHistory || busy || localRequestPendingRef.current) return;
    if (!localSessionIsCurrent) {
      notify({ tone: 'error', title: '请重新选择需要修改的文字', detail: '正文已发生变化，重新选择后可以继续修改。' });
      return;
    }
    const session = activeLocalSession;
    const instruction = localInstruction.trim();
    const roundId = `round-${++localSequenceRef.current}`;
    localRequestPendingRef.current = true;
    setLocalSessions((current) => current.map((item) => item.id === session.id
      ? { ...item, rounds: [...item.rounds, { id: roundId, instruction, status: 'pending' }] } : item));
    setLocalSelectionExpanded(false);
    setLocalInstruction('');
    setBusy('local');
    try {
      const suggestion = await desktopApi.requestLocalEdit({
        essayId: detail.metadata.id,
        version: detail.metadata.currentVersion,
        content,
        selectedText: session.text,
        occurrence: session.occurrence,
        instruction,
        draftText: session.draftText,
        conversation: session.rounds.filter((round) => round.status === 'complete' && round.suggestion)
          .map((round) => ({ instruction: round.instruction, replacement: round.suggestion!.replacement })),
      });
      setLocalSessions((current) => current.map((item) => item.id === session.id ? {
        ...item,
        draftText: suggestion.replacement,
        baseRoundId: roundId,
        rounds: item.rounds.map((round) => round.id === roundId
          ? { ...round, status: 'complete', suggestion } : round),
      } : item));
    } catch (error) {
      const message = getErrorMessage(error);
      setLocalSessions((current) => current.map((item) => item.id === session.id ? {
        ...item,
        rounds: item.rounds.map((round) => round.id === roundId ? { ...round, status: 'error', error: message } : round),
      } : item));
      setLocalInstruction(instruction);
    } finally {
      localRequestPendingRef.current = false;
      setBusy(null);
    }
  };

  const openVersion = async (version: EssayVersionSummary) => {
    if (busy) return;
    readCurrentDraft();
    setBusy('version');
    try {
      const loaded = await desktopApi.loadEssayVersion(detail.metadata.id, version.version);
      hideSavedFullSuggestions(loaded.suggestions, loaded.version, true);
      setViewedVersion(loaded);
      setActiveId(loaded.suggestions[0]?.id ?? '');
      setView('annotated');
    } catch (error) {
      notify({ tone: 'error', title: '历史版本加载失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const persist = async (preserveSelection = false) => {
    if (busy || isFinal || isViewingHistory) return;
    const rememberSelection = () => {
      const editor = editorRef.current;
      if (preserveSelection && editor && document.activeElement === editor) {
        pendingEditorSelectionRef.current = captureEditorSelection(editor);
      }
    };
    rememberSelection();
    const revision = editorInputRevisionRef.current;
    setBusy('save');
    try {
      const savedDetail = await desktopApi.saveRevision({
        essayId: detail.metadata.id,
        version: detail.metadata.currentVersion,
        content: readCurrentDraft(),
        suggestions,
      });
      rememberSelection();
      readCurrentDraft();
      setDetail(savedDetail);
      hideSavedFullSuggestions(savedDetail.suggestions, savedDetail.metadata.currentVersion);
      setSaved(editorInputRevisionRef.current === revision);
      await refreshVersions();
      notify({ tone: 'success', title: '草稿已保存' });
    } catch (error) {
      notify({ tone: 'error', title: '保存失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  useSaveShortcut(() => persist(true));

  const saveAsNewVersion = async () => {
    if (busy || isFinal || isViewingHistory) return;
    setBusy('new-version');
    try {
      const next = await desktopApi.saveAsNewVersion({
        essayId: detail.metadata.id,
        version: detail.metadata.currentVersion,
        content: readCurrentDraft(),
        suggestions,
      });
      setDetail(next);
      setContent(next.content);
      setSuggestions(next.suggestions);
      hideSavedFullSuggestions(next.suggestions, next.metadata.currentVersion);
      setActiveId('');
      setViewedVersion(null);
      clearLocalEdit();
      setSaved(true);
      await refreshVersions();
      notify({ tone: 'success', title: `已保存为第 ${next.metadata.currentVersion} 版` });
    } catch (error) {
      notify({ tone: 'error', title: '保存新版失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const restoreViewedVersion = async () => {
    if (busy || !viewedVersion) return;
    if (!saved) {
      notify({ tone: 'error', title: '请先保存当前修改', detail: '保存后再恢复历史版本，避免当前工作稿丢失。' });
      return;
    }
    setBusy('restore');
    try {
      const restored = await desktopApi.restoreEssayVersion(detail.metadata.id, viewedVersion.version);
      setDetail(restored);
      setContent(restored.content);
      setSuggestions(restored.suggestions);
      setActiveId('');
      setViewedVersion(null);
      clearLocalEdit();
      setSaved(true);
      await refreshVersions();
      notify({ tone: 'success', title: `已将第 ${viewedVersion.version} 版恢复到当前草稿`, detail: '已保存的版本保持不变。' });
    } catch (error) {
      notify({ tone: 'error', title: '恢复版本失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const continueReview = async () => {
    if (busy || isFinal || isViewingHistory || hasPendingFullSuggestions) return;
    const currentContent = readCurrentDraft();
    if (!currentContent.trim()) {
      notify({ tone: 'error', title: '请先填写作文正文' });
      return;
    }
    setBusy('review');
    try {
      const reviewed = await desktopApi.reviewEssay({
        essayId: detail.metadata.id,
        title: detail.metadata.title,
        content: currentContent,
        version: detail.metadata.currentVersion,
        suggestions,
      });
      setDetail(reviewed);
      setContent(reviewed.content);
      setSuggestions(reviewed.suggestions);
      setHiddenFullSuggestions(new Set());
      setFullSuggestionExpansion(new Map());
      setActiveId(reviewed.suggestions[0]?.id ?? '');
      setSuggestionTab('full');
      setViewedVersion(null);
      clearLocalEdit();
      setSaved(false);
      setView('annotated');
      notify({ tone: 'success', title: '全文批改完成' });
    } catch (error) {
      notify({ tone: 'error', title: '继续批改失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const finalize = async () => {
    if (busy || isFinal || isViewingHistory) return;
    setBusy('final');
    try {
      const finalDetail = await desktopApi.finalizeEssay({
        essayId: detail.metadata.id,
        version: detail.metadata.currentVersion,
        content: readCurrentDraft(),
        suggestions,
      });
      setDetail(finalDetail);
      setContent(finalDetail.content);
      setSuggestions(finalDetail.suggestions);
      hideSavedFullSuggestions(finalDetail.suggestions, finalDetail.metadata.currentVersion);
      setSaved(true);
      setViewedVersion(null);
      clearLocalEdit();
      setView('preview');
      await refreshVersions();
      notify({ tone: 'success', title: '作文已定稿并保存为 final.md' });
    } catch (error) {
      notify({ tone: 'error', title: '定稿失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const printPreview = async () => {
    if (view !== 'preview') return;
    setBusy('print');
    try {
      await desktopApi.printCurrentWindow();
    } catch (error) {
      notify({ tone: 'error', title: '无法打开打印窗口', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="review-page">
      <header className="detail-toolbar review-toolbar">
        <button type="button" className="detail-back" onClick={onBack}>
          <ChevronRight /> 返回
        </button>
        <div className="mode-row">
          <div className="mode-switch">
            <button type="button" className={view === 'annotated' ? 'is-active' : ''} onClick={() => { readCurrentDraft(); setView('annotated'); }}>
              <ListChecks /> 原文标记
            </button>
            <button type="button" className={view === 'preview' ? 'is-active' : ''} onClick={() => { readCurrentDraft(); setView('preview'); }}>
              <Sparkles /> 修改预览
            </button>
          </div>
        </div>
      </header>

      <div className="review-workspace">
        <aside className={`version-rail ${versionsCollapsed ? 'versions-collapsed' : ''}`}>
          <div className="review-side-controls">
          <div className="side-essay-title">
            <span>作文题目</span>
            <strong>{detail.metadata.title}</strong>
          </div>
          <div className="side-tag-field">
            <div className="side-field-heading">
              <span>作文标签</span>
              {!editingTags ? <button type="button" onClick={() => { setDraftTags(detail.metadata.tags); setEditingTags(true); }}>编辑</button> : null}
            </div>
            {editingTags ? (
              <>
                <TagEditor tags={draftTags} commonTags={commonTags} recentTags={availableTags} onChange={setDraftTags} />
                <div className="side-tag-actions">
                  <button type="button" disabled={savingTags} onClick={() => { setDraftTags(detail.metadata.tags); setEditingTags(false); }}>取消</button>
                  <button type="button" className="is-primary" disabled={savingTags} onClick={() => void saveTags()}>{savingTags ? <LoaderCircle className="spin" /> : <Check />}保存</button>
                </div>
              </>
            ) : (
              <div className="readonly-tags">
                {detail.metadata.tags.map((tag) => <span key={tag}>{tag}</span>)}
                {!detail.metadata.tags.length ? <em>未添加</em> : null}
              </div>
            )}
          </div>
          <div className="side-readonly-field">
            <span>作文要求</span>
            <p>{requirements.trim() || '未填写'}</p>
          </div>
          {reviewPrompt.trim() ? (
            <div className="side-readonly-field">
              <span>这篇的批改提示词</span>
              <p>{reviewPrompt}</p>
            </div>
          ) : null}
          </div>
          <div className={`version-section ${versionsCollapsed ? 'is-collapsed' : ''}`}>
          <button type="button" className="version-section-toggle" onClick={() => setVersionsCollapsed((current) => !current)}>
            <div><strong>版本列表</strong><span>{versions.length} 个已保存版本</span></div>
            {versionsCollapsed ? <ChevronDown /> : <ChevronUp />}
          </button>
          {!versionsCollapsed ? (
            <>
              <button type="button" className={`current-draft-toggle ${!isViewingHistory ? 'is-active' : ''}`} disabled={Boolean(busy)} onClick={() => setViewedVersion(null)}>
                <FileStack /><span>{isFinal ? '定稿正文' : '当前草稿'}</span>{!saved ? <small>未保存</small> : null}
              </button>
              {isViewingHistory ? (
                <div className="version-viewing-note"><CircleDot />正在查看第 {viewedVersion!.version} 版 · 只读</div>
              ) : null}
              <div className="version-list">
                {versions.map((version) => {
                  const selected = viewedVersion?.version === version.version;
                  return (
                    <button
                      type="button"
                      key={version.version}
                      className={`version-node ${version.isCurrent ? 'is-live' : 'is-done'} ${selected ? 'is-selected' : ''}`}
                      disabled={Boolean(busy)}
                      onClick={() => void openVersion(version)}
                    >
                      <i>{String(version.version).padStart(2, '0')}</i>
                      <div>
                        <strong>{version.label}</strong>
                        <span>{formatDate(version.createdAt)}</span>
                      </div>
                      {selected ? <CircleDot /> : <ChevronRight />}
                    </button>
                  );
                })}
                {versionsLoading && <LoaderCircle className="version-loader spin" />}
                {!versionsLoading && !versions.length ? <p className="version-empty">暂无保存版本</p> : null}
              </div>
            </>
          ) : null}
          </div>
        </aside>

        <div className="review-main">
          <div className={`review-grid mode-${view}`}>
          <div className="paper panel">
            <div className="panel-head">
              <div className={`paper-heading-title ${view === 'annotated' ? 'is-annotated' : ''}`}>
                <strong className="paper-document-title">
                  <span className="paper-document-name" title={detail.metadata.title}>
                    {isViewingHistory
                      ? `${detail.metadata.title} · 第 ${viewedVersion!.version} 版 · 只读`
                      : view === 'annotated' ? detail.metadata.title : '预览'}
                  </span>
                  <UnsavedIndicator visible={!saved && !isViewingHistory} />
                </strong>
                {view === 'annotated' ? (
                  <span className="word-count review-word-count" aria-label="正文字数" title="统计正文字符（含标点），不计空格和换行">
                    {visibleWordCount} 字
                  </span>
                ) : null}
              </div>
              {view === 'preview' ? (
                <button type="button" className="button secondary preview-print-button" disabled={Boolean(busy)} onClick={() => void printPreview()}>
                  {busy === 'print' ? <LoaderCircle className="spin" /> : <Printer />} 打印
                </button>
              ) : null}
            </div>
            {view === 'annotated' ? (
              <div
                key={isViewingHistory ? `version-${viewedVersion!.version}` : content}
                ref={editorRef}
                className={`annotated-editor essay-copy essay-text ${editorLocked ? 'is-locked' : ''}`}
                contentEditable={!editorLocked ? 'plaintext-only' : false}
                aria-busy={busy === 'review'}
                aria-keyshortcuts="Control+s Meta+s"
                suppressContentEditableWarning
                spellCheck={false}
                onInput={(event) => {
                  editorInputRevisionRef.current += 1;
                  editorDirtyRef.current = true;
                  setSaved(false);
                  setEditingWordCount({ source: content, count: countEssayCharacters(readEditableText(event.currentTarget)) });
                }}
                onMouseUp={(event) => captureSelection(event.currentTarget)}
                onKeyDown={(event) => {
                  if (editorLocked || event.target !== event.currentTarget
                    || !isParagraphIndentShortcut(event)) return;
                  if (indentEditableParagraph(event.currentTarget, event.key)) event.preventDefault();
                }}
                onKeyUp={(event) => captureSelection(event.currentTarget)}
                onBlur={(event) => {
                  if (isViewingHistory || isFinal) return;
                  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                  if (!editorDirtyRef.current) return;
                  editorDirtyRef.current = false;
                  setEditingWordCount(null);
                  const next = readEditableText(event.currentTarget);
                  if (next !== content) {
                    setContent(next);
                    setSaved(false);
                  }
                }}
              >
                <AnnotatedArticle
                  content={visibleContent}
                  suggestions={fullSuggestions}
                  showAnnotations={suggestionTab === 'full'}
                  activeId={activeId}
                  onSelect={selectSuggestion}
                />
              </div>
            ) : (
              <article className="essay-copy preview-copy">
                <header className="print-essay-heading">
                  <h1>{detail.metadata.title}</h1>
                </header>
                <div className="essay-text">{visibleContent}</div>
              </article>
            )}
          </div>

          {view === 'annotated' ? (
            <aside className="suggestions panel">
              <div
                className="suggestion-tabs"
                role="tablist"
                aria-label="修改建议"
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const nextTab = event.key === 'Home' ? 'full'
                    : event.key === 'End' ? 'local'
                      : suggestionTab === 'local' ? 'full' : 'local';
                  readCurrentDraft();
                  setSuggestionTab(nextTab);
                  event.currentTarget.querySelector<HTMLButtonElement>(`#suggestion-tab-${nextTab}`)?.focus();
                }}
              >
                <button
                  type="button"
                  role="tab"
                  id="suggestion-tab-full"
                  aria-selected={suggestionTab === 'full'}
                  tabIndex={suggestionTab === 'full' ? 0 : -1}
                  aria-controls="suggestion-panel-full"
                  className={suggestionTab === 'full' ? 'is-active' : ''}
                  onClick={() => { readCurrentDraft(); setSuggestionTab('full'); }}
                >
                  <ListChecks /> 全文建议 <b>{fullSuggestions.length}</b>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="suggestion-tab-local"
                  aria-selected={suggestionTab === 'local'}
                  tabIndex={suggestionTab === 'local' ? 0 : -1}
                  aria-controls="suggestion-panel-local"
                  className={suggestionTab === 'local' ? 'is-active' : ''}
                  onClick={() => { readCurrentDraft(); setSuggestionTab('local'); }}
                >
                  <MessageSquareText /> 局部修改 <b>{localRoundCount}</b>
                </button>
              </div>
              <div
                className="suggestion-tab-panel"
                role="tabpanel"
                id={`suggestion-panel-${suggestionTab}`}
                aria-labelledby={`suggestion-tab-${suggestionTab}`}
              >
              {suggestionTab === 'local' ? isViewingHistory || isFinal ? (
                <div className="suggestion-empty">
                  <MessageSquareText />
                  <strong>{isViewingHistory ? '历史版本只读' : '作文已定稿'}</strong>
                  <span>{isViewingHistory ? '返回当前版本后可继续局部修改。' : '局部聊天仅保留在本次打开的页面中。'}</span>
                </div>
              ) : (
                <>
                  <div className="local-chat-selection">
                    <button
                      type="button"
                      className="local-selection-toggle"
                      disabled={!selectedText}
                      onClick={() => setLocalSelectionExpanded((current) => !current)}
                      aria-expanded={Boolean(selectedText) && localSelectionExpanded}
                    >
                      <span>{selectedText ? `当前选区 · ${countEssayCharacters(selectedText)} 字` : '先在左侧正文中选择一句或一段'}</span>
                      {selectedText ? localSelectionExpanded ? <ChevronUp /> : <ChevronDown /> : null}
                    </button>
                    {selectedText && localSelectionExpanded ? (
                      <div className="selected-quote has-selection" aria-label="选中原文">{selectedText}</div>
                    ) : null}
                    {activeLocalSession && !localSessionIsCurrent ? (
                      <p className="local-target-warning">正文已变化，请重新选择需要修改的文字。</p>
                    ) : null}
                  </div>
                  <div className="local-edit-chat" ref={localConversationRef} aria-label="本次局部修改结果">
                    {localRoundCount ? localSessions.filter((session) => session.rounds.length).map((session) => {
                      const canApply = session.version === detail.metadata.currentVersion && session.document === content;
                      return (
                        <section key={session.id} className="local-chat-session" aria-label="选区修改结果">
                          <div className="local-chat-scope" title={session.original}>
                            <span>选区</span><span>{session.original}</span>
                          </div>
                          {session.rounds.map((round) => (
                            <article key={round.id} className={`local-result-card ${session.baseRoundId === round.id && session.id === activeLocalSessionId ? 'is-base' : ''}`} aria-label="局部修改结果">
                              <div className="local-result-heading">
                                <h3>{round.instruction}</h3>
                                {round.status === 'complete' && round.suggestion ? (
                                  <button
                                    type="button"
                                    className={`local-result-apply ${session.appliedRoundId === round.id ? 'is-applied' : ''}`}
                                    disabled={Boolean(busy) || !canApply
                                      || (session.appliedRoundId === round.id && !session.undoStack?.length)}
                                    aria-label={session.appliedRoundId === round.id ? '撤销本次替换' : '替换原文'}
                                    title={!canApply
                                      ? session.appliedRoundId === round.id ? '正文已变化，暂不能撤销，以免覆盖后续修改' : '正文或版本已变化，请重新选择文字后修改'
                                      : session.appliedRoundId === round.id ? '已替换，点击撤销本次替换' : '替换原文'}
                                    onClick={() => applyLocalReply(session, round)}
                                  >
                                    {session.appliedRoundId === round.id ? <Undo2 /> : <Check />}
                                  </button>
                                ) : round.status === 'pending' ? <LoaderCircle className="local-result-loading spin" /> : null}
                              </div>
                              <div className="local-result-body">
                                {round.status === 'pending' ? (
                                  <p className="local-reply-pending" role="status">正在改写…</p>
                                ) : round.status === 'error' ? (
                                  <p className="local-reply-error" role="alert">{round.error} 可以在下方调整要求后重试。</p>
                                ) : round.suggestion ? (
                                  <p className="local-reply-text">{round.suggestion.replacement}</p>
                                ) : null}
                              </div>
                            </article>
                          ))}
                        </section>
                      );
                    }) : (
                      <div className="local-chat-empty"><MessageSquareText /><span>选中文字，告诉 AI 你想怎样修改。</span></div>
                    )}
                  </div>
                  <div className="local-chat-input">
                  <form
                    className="local-edit-composer"
                    aria-label="局部修改输入框"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void requestLocalEdit();
                    }}
                  >
                    <textarea
                      ref={localInstructionRef}
                      aria-label="局部修改要求"
                      aria-describedby="local-edit-shortcuts"
                      rows={2}
                      value={localInstruction}
                      readOnly={busy === 'local'}
                      onChange={(event) => setLocalInstruction(event.target.value)}
                      onCompositionStart={() => { localInstructionComposingRef.current = true; }}
                      onCompositionEnd={() => { localInstructionComposingRef.current = false; }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.shiftKey || localInstructionComposingRef.current
                          || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                        event.preventDefault();
                        if (!event.repeat) event.currentTarget.form?.requestSubmit();
                      }}
                      placeholder={activeLocalSession?.rounds.length ? '继续补充要求，例如：再自然一点，保留上一版的动作描写' : '告诉 AI 这段要怎么改，例如：增加动作描写，保持原意'}
                    />
                    <div className="local-edit-composer-actions">
                      <span id="local-edit-shortcuts">Enter 发送 · Shift+Enter 换行</span>
                    <button
                      type="submit"
                      className="local-edit-send"
                      aria-label={busy === 'local' ? '正在生成修改' : '生成修改'}
                      title={busy === 'local' ? '正在生成修改' : '生成修改（Enter）'}
                      disabled={!localSessionIsCurrent || !localInstruction.trim() || Boolean(busy)}
                    >
                      {busy === 'local' ? <LoaderCircle className="spin" /> : <ArrowUp />}
                    </button>
                    </div>
                  </form>
                  </div>
                </>
              ) : null}
              {suggestionTab === 'full' && !isViewingHistory ? (
                <div className="full-suggestion-actions">
                  <button type="button" className="button primary full-review-button" disabled={hasPendingFullSuggestions || isFinal || Boolean(busy)} onClick={continueReview} title={hasPendingFullSuggestions ? '请先接受或忽略当前待处理的全文建议' : undefined}>
                    {busy === 'review' ? <LoaderCircle className="spin" /> : <WandSparkles />} AI修改
                  </button>
                  <button type="button" className="button secondary" disabled={!fullSuggestions.length || isFinal || Boolean(busy)} onClick={acceptAll}>
                    <Check /> 接受全部
                  </button>
                  <button type="button" className="button ghost danger" disabled={!fullSuggestions.length || isFinal || Boolean(busy)} onClick={ignoreAll}>
                    <X /> 忽略全部
                  </button>
                </div>
              ) : null}
              {suggestionTab === 'full' ? (
              <div className="suggestion-list">
                {fullSuggestions.length ? fullSuggestions.map((suggestion, index) => {
                  const resolved = suggestion.status !== 'pending';
                  const expanded = fullSuggestionExpansion.get(`${visibleSuggestionScope}:${visibleVersion}:${suggestion.id}`) ?? !resolved;
                  return (
                    <article key={suggestion.id} className={`suggestion-card is-${suggestion.status} ${activeId === suggestion.id ? 'is-active' : ''} ${expanded ? '' : 'is-collapsed'}`}>
                      <div className={`suggestion-toolbar ${isViewingHistory ? 'is-readonly' : ''}`}>
                        <i className="suggestion-index">{String(index + 1).padStart(2, '0')}</i>
                        <button type="button" className="suggestion-meta-compact" onClick={() => setActiveId(suggestion.id)}>
                          <span>{suggestion.kind}</span><em>{suggestion.location}</em>
                        </button>
                        {!isViewingHistory ? (
                          <div className="suggestion-icon-actions">
                            <button
                              type="button"
                              className={`suggestion-action accept-action ${suggestion.status === 'accepted' ? 'is-selected' : ''}`}
                              disabled={isFinal || Boolean(busy) || suggestion.status === 'accepted'}
                              onClick={() => updateSuggestion(suggestion.id, 'accepted')}
                              aria-label="接受建议"
                              title="接受建议"
                            >
                              <Check />
                            </button>
                            <button
                              type="button"
                              className={`suggestion-action ignore-action ${suggestion.status === 'ignored' ? 'is-selected' : ''}`}
                              disabled={isFinal || Boolean(busy) || suggestion.status === 'ignored'}
                              onClick={() => updateSuggestion(suggestion.id, 'ignored')}
                              aria-label="忽略建议"
                              title="忽略建议"
                            >
                              <X />
                            </button>
                          </div>
                        ) : (
                          <div className="suggestion-readonly-actions">
                            <span className={`suggestion-state is-${suggestion.status}`} title={suggestion.status === 'accepted' ? '已接受' : suggestion.status === 'ignored' ? '已忽略' : '待处理'}>
                              {suggestion.status === 'accepted' ? <Check /> : suggestion.status === 'ignored' ? <X /> : <CircleDot />}
                            </span>
                            {resolved ? (
                              <button type="button" className="suggestion-expand-icon" onClick={() => toggleResolvedSuggestion(suggestion.id)} aria-label={expanded ? '收起建议' : '展开建议'}>
                                {expanded ? <ChevronUp /> : <ChevronDown />}
                              </button>
                            ) : null}
                          </div>
                        )}
                      </div>
                      {expanded ? (
                        <div className="suggestion-detail">
                          <del>{suggestion.original}</del>
                          <div className="replacement"><ChevronRight /><span>{suggestion.replacement}</span></div>
                          <p>{suggestion.reason}</p>
                          {resolved ? (
                            <button type="button" className="collapse-suggestion" onClick={() => toggleResolvedSuggestion(suggestion.id)}>
                              <ChevronUp /> 收起当前建议
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <button type="button" className="collapsed-suggestion" onClick={() => toggleResolvedSuggestion(suggestion.id)}>
                          <span>{suggestion.status === 'accepted' ? '已应用：' : '已忽略：'}</span>
                          <strong>{suggestion.status === 'accepted' ? suggestion.replacement : suggestion.original}</strong>
                          <ChevronDown />
                        </button>
                      )}
                    </article>
                  );
                }) : (
                  <div className="suggestion-empty">
                    <Sparkles />
                    <strong>{hasCompletedFullSuggestions ? '本轮建议已全部处理' : '暂无全文建议'}</strong>
                    <span>{hasCompletedFullSuggestions
                      ? isViewingHistory ? '这个版本没有待处理的建议。' : isFinal ? '这篇作文已定稿。' : '可以再次点击“AI修改”，或预览后定稿。'
                      : isViewingHistory
                      ? '这个版本没有保存全文建议。'
                      : isFinal ? '这篇作文没有全文批改建议。' : '点击上方“AI修改”生成全文建议。'}</span>
                  </div>
                )}
              </div>
              ) : null}
              </div>
            </aside>
          ) : null}
          </div>
          <div className={`review-bottom-actions ${isViewingHistory ? 'is-history' : ''}`}>
          {isViewingHistory ? (
            <>
              <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => setViewedVersion(null)}>
                <ChevronRight /> 返回{isFinal ? '定稿正文' : '当前草稿'}
              </button>
              <button type="button" className="button primary" disabled={Boolean(busy) || !saved} onClick={() => void restoreViewedVersion()} title={!saved ? '请先保存当前工作稿' : undefined}>
                {busy === 'restore' ? <LoaderCircle className="spin" /> : <RotateCcw />} 恢复为草稿
              </button>
            </>
          ) : (
            <>
              <button type="button" className="button secondary" title="保存草稿（Ctrl+S / ⌘S）" disabled={isFinal || Boolean(busy)} onClick={() => void persist()}>
                {busy === 'save' ? <LoaderCircle className="spin" /> : <Save />} 保存草稿
              </button>
              <button type="button" className="button secondary" disabled={isFinal || Boolean(busy)} onClick={() => void saveAsNewVersion()}>
                {busy === 'new-version' ? <LoaderCircle className="spin" /> : <FilePlus2 />} 保存新版
              </button>
              <button type="button" className="button finalize" disabled={isFinal || Boolean(busy)} onClick={finalize}>
                {busy === 'final' ? <LoaderCircle className="spin" /> : <ShieldCheck />}
                {isFinal ? '已定稿' : '定稿'}
              </button>
            </>
          )}
          </div>
        </div>
      </div>
    </section>
  );
}

function ConversationScreen({
  essay,
  onBack,
  notify,
}: {
  essay: EssaySummary;
  onBack: () => void;
  notify: (toast: Toast) => void;
}) {
  const [entries, setEntries] = useState<ModelConversationEntry[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<ModelConversationEntry | 'all' | null>(null);
  const [deleting, setDeleting] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await desktopApi.listModelConversations(essay.id);
      setEntries(loaded);
    } catch (error) {
      notify({ tone: 'error', title: '对话记录读取失败', detail: getErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [essay.id, notify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selected = entries.find((entry) => entry.id === selectedId) ?? entries[0];

  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
    if (!selected && selectedId) setSelectedId('');
  }, [selected, selectedId]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete === 'all') {
        await desktopApi.clearModelConversations(essay.id);
        setEntries([]);
        setSelectedId('');
        notify({ tone: 'success', title: '本篇对话记录已清空' });
      } else {
        await desktopApi.deleteModelConversation(essay.id, pendingDelete.id);
        setEntries((current) => current.filter((entry) => entry.id !== pendingDelete.id));
        if (selectedId === pendingDelete.id) setSelectedId('');
        notify({ tone: 'success', title: '对话记录已删除' });
      }
      setPendingDelete(null);
    } catch (error) {
      notify({ tone: 'error', title: '删除失败', detail: getErrorMessage(error) });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="page conversation-page">
      <header className="detail-toolbar conversation-toolbar">
        <button type="button" className="detail-back" onClick={onBack}>
          <ChevronRight /> 返回
        </button>
        <div className="conversation-toolbar-actions">
          <button type="button" className="button danger" disabled={loading || !entries.length} onClick={() => setPendingDelete('all')}>
            <Trash2 /> 清空本篇
          </button>
          <button type="button" className="button secondary" disabled={loading} onClick={() => void refresh()}>
            {loading ? <LoaderCircle className="spin" /> : <RefreshCw />} 刷新记录
          </button>
        </div>
      </header>

      <div className="conversation-grid">
        <aside className="conversation-list panel">
          {loading ? (
            <div className="conversation-empty"><LoaderCircle className="spin" /><span>正在读取记录</span></div>
          ) : entries.length ? (
            entries.map((entry) => (
              <div key={entry.id} className={`conversation-list-item ${selected?.id === entry.id ? 'is-active' : ''}`}>
                <button
                  type="button"
                  className="conversation-select"
                  onClick={() => setSelectedId(entry.id)}
                >
                  <div className="conversation-list-title">
                    <span>{entry.kind}</span>
                    <i className={entry.error ? 'is-error' : 'is-success'}>{entry.error ? '请求失败' : '已返回'}</i>
                  </div>
                  <strong>{entry.version ? `第 ${entry.version} 版` : entry.kind}</strong>
                  <small>{entry.version ? `第 ${entry.version} 版 · ` : ''}{formatDate(entry.createdAt)}</small>
                  <em>{entry.model}</em>
                </button>
                <button
                  type="button"
                  className="conversation-delete"
                  aria-label={`删除 ${formatDate(entry.createdAt)} 的对话记录`}
                  onClick={() => setPendingDelete(entry)}
                >
                  <Trash2 />
                </button>
              </div>
            ))
          ) : (
            <div className="conversation-empty"><SquareTerminal /><strong>这篇作文还没有对话记录</strong><span>完成一次全篇批改或局部修改后会显示在这里。</span></div>
          )}
        </aside>

        <section className="conversation-detail panel">
          {selected ? (
            <>
              <div className="conversation-meta">
                <div><span>类型</span><strong>{selected.kind}</strong></div>
                <div><span>模型</span><strong>{selected.model}</strong></div>
                <div><span>服务商</span><strong>{selected.providerName || '未命名'}</strong></div>
                <div><span>时间</span><strong>{formatDate(selected.createdAt)}</strong></div>
                <div className="conversation-endpoint"><span>实际接口</span><strong>{selected.endpoint}</strong></div>
              </div>
              <div className="conversation-messages">
                <article className="conversation-message system-message">
                  <header><Server /><strong>System</strong><span>实际发送的系统提示词</span></header>
                  <pre>{selected.systemPrompt}</pre>
                </article>
                <article className="conversation-message user-message">
                  <header><UserRound /><strong>User</strong><span>实际发送的用户消息</span></header>
                  <pre>{selected.userPrompt}</pre>
                </article>
                <article className={`conversation-message assistant-message ${selected.error ? 'has-error' : ''}`}>
                  <header><Bot /><strong>{selected.error ? 'Error' : 'Assistant'}</strong><span>{selected.error ? '模型请求失败信息' : '模型原始回复'}</span></header>
                  <pre>{selected.error || selected.assistantResponse || '模型没有返回内容'}</pre>
                </article>
              </div>
            </>
          ) : (
            <div className="conversation-empty"><SquareTerminal /><strong>选择一条记录查看详情</strong></div>
          )}
        </section>
      </div>

      {pendingDelete ? (
        <div className="confirm-backdrop" role="presentation" onClick={() => { if (!deleting) setPendingDelete(null); }}>
          <div
            className="confirm-dialog panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-conversation-title"
            onClick={(event) => event.stopPropagation()}
          >
            <strong id="delete-conversation-title">{pendingDelete === 'all' ? '清空本篇对话记录？' : '删除这条对话记录？'}</strong>
            <p>
              {pendingDelete === 'all'
                ? `将删除「${essay.title}」保存的全部真实模型请求与回复。`
                : '将删除这次真实模型请求与回复。'}
              作文正文、版本和用于后续批改的修改历程不会受影响。
            </p>
            <div className="confirm-actions">
              <button type="button" className="button secondary" disabled={deleting} onClick={() => setPendingDelete(null)}>
                取消
              </button>
              <button type="button" className="button danger" disabled={deleting} onClick={() => void confirmDelete()}>
                {deleting ? <LoaderCircle className="spin" /> : <Trash2 />} {pendingDelete === 'all' ? '清空' : '删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function SettingsScreen({
  initial,
  theme,
  onThemeChange,
  onSaved,
  notify,
}: {
  initial: SettingsView;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  onSaved: (settings: SettingsView) => void;
  notify: (toast: Toast) => void;
}) {
  const [form, setForm] = useState<SettingsInput>({ ...initial, apiKey: '' });
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);

  useEffect(() => setForm({ ...initial, apiKey: '' }), [initial]);

  const update = <Key extends keyof SettingsInput,>(key: Key, value: SettingsInput[Key]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const chooseFolder = async () => {
    const selected = await desktopApi.chooseLibraryFolder();
    if (selected) update('libraryPath', selected);
  };

  const save = async () => {
    if (busy) return;
    setBusy('save');
    try {
      const settings = await desktopApi.saveSettings(form);
      onSaved(settings);
      setForm({ ...settings, apiKey: '' });
      notify({ tone: 'success', title: '设置已保存', detail: 'API Key 已和其他模型设置一起保存在本机。' });
    } catch (error) {
      notify({ tone: 'error', title: '保存设置失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  useSaveShortcut(save);

  const test = async () => {
    setBusy('test');
    try {
      const response = await desktopApi.testModel(form);
      notify({ tone: 'success', title: '模型连接成功', detail: response });
    } catch (error) {
      notify({ tone: 'error', title: '连接测试失败', detail: getErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="page settings-page">
      <header className="page-heading">
        <div>
          <h1>设置</h1>
          <p>模型配置保存在本机设置文件中，不会写入作文文件。</p>
        </div>
        <div className={`key-state ${initial.hasApiKey ? 'is-ready' : ''}`}>
          <i /> {initial.hasApiKey ? '密钥已配置' : '密钥未配置'}
        </div>
      </header>

      <div className="settings-grid">
        <div className="settings-panel appearance-settings panel">
          <div className="section-title"><strong>界面外观</strong></div>
          <div className="theme-options" aria-label="界面外观">
            <button type="button" className={theme === 'light' ? 'is-active' : ''} onClick={() => onThemeChange('light')}>
              <Sun /> 白天模式
            </button>
            <button type="button" className={theme === 'dark' ? 'is-active' : ''} onClick={() => onThemeChange('dark')}>
              <Moon /> 黑夜模式
            </button>
          </div>
        </div>
        <div className="settings-panel panel">
          <div className="section-title"><strong>大模型接口</strong></div>
          <div className="form-grid two-columns">
            <label><span>服务商名称</span><input value={form.providerName} onChange={(event) => update('providerName', event.target.value)} /></label>
            <label><span>模型名称</span><input value={form.model} onChange={(event) => update('model', event.target.value)} placeholder="例如 gpt-5-mini" /></label>
          </div>
          <label>
            <span>API Base URL</span>
            <input value={form.apiBaseUrl} onChange={(event) => update('apiBaseUrl', event.target.value)} placeholder="https://服务商地址/v1" />
            <small className="field-note">第三方模型请填写服务商给出的地址。只改模型名称和密钥、地址仍是 https://api.openai.com/v1 时，请求会发给 OpenAI。</small>
          </label>
          <label>
            <span>API Key</span>
            <input type="password" value={form.apiKey} onChange={(event) => update('apiKey', event.target.value)} placeholder={initial.hasApiKey ? '************（留空不修改）' : '输入 API Key'} />
          </label>
          <div className="settings-actions">
            <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={test}>
              {busy === 'test' ? <LoaderCircle className="spin" /> : <TestTube2 />} 测试连接
            </button>
          </div>
        </div>

        <div className="settings-panel panel">
          <div className="section-title"><strong>本地作文目录</strong></div>
          <label>
            <span>资料库位置</span>
            <div className="folder-input">
              <input value={form.libraryPath} onChange={(event) => update('libraryPath', event.target.value)} />
              <button type="button" onClick={chooseFolder}><FolderOpen /> 选择</button>
            </div>
          </label>
          <div className="storage-example">
            <Database />
            <span>每篇作文独立保存提示词、草稿、批改记录、完整修改历程和最终定稿。</span>
          </div>
        </div>

        <div className="settings-panel tag-settings panel">
          <div className="section-title">
            <strong>常用标签</strong>
            <span>用于新建作文、作文详情和文库筛选中的快捷选择。</span>
          </div>
          <CommonTagsEditor tags={form.commonTags} onChange={(tags) => update('commonTags', tags)} />
        </div>

        <AppUpdateSettings />

        <div className="settings-panel prompt-settings panel">
          <div className="section-title"><strong>作文批改提示词</strong></div>
          <label>
            <span>系统提示词</span>
            <textarea value={form.reviewPrompt} onChange={(event) => update('reviewPrompt', event.target.value)} />
            <small className="field-note">所有作文共用这些输出规则。每篇作文还可以单独写批改提示词，批改时会一起提交。</small>
          </label>
        </div>
      </div>

      <footer className="settings-footer">
        <button type="button" className="button primary" disabled={Boolean(busy)} onClick={save}>
          {busy === 'save' ? <LoaderCircle className="spin" /> : <Save />} 保存全部设置
        </button>
      </footer>
    </section>
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('library');
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [essays, setEssays] = useState<EssaySummary[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [activeEssay, setActiveEssay] = useState<EssayDetail | null>(null);
  const [activeEssaySaved, setActiveEssaySaved] = useState(true);
  const [conversationEssay, setConversationEssay] = useState<EssaySummary | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<Toast | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.localStorage.getItem('yifan-sidebar-collapsed') === 'true',
  );
  const [theme, setTheme] = useState<ThemeMode>(
    () => window.localStorage.getItem('yifan-theme') === 'light' ? 'light' : 'dark',
  );

  const notify = useCallback((next: Toast) => {
    setToast(next);
    window.setTimeout(() => setToast(null), 3600);
  }, []);

  const refreshEssays = useCallback(async (nextQuery: string, nextTags: string[]) => {
    setLoading(true);
    try {
      setEssays(await desktopApi.listEssays(nextQuery, nextTags));
    } catch (error) {
      notify({ tone: 'error', title: '无法读取本地文库', detail: getErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const refreshTags = useCallback(async () => {
    try {
      setAvailableTags(await desktopApi.listEssayTags());
    } catch (error) {
      notify({ tone: 'error', title: '标签读取失败', detail: getErrorMessage(error) });
    }
  }, [notify]);

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const loaded = await desktopApi.loadSettings();
        setSettings(loaded);
        const [loadedEssays, loadedTags] = await Promise.all([
          desktopApi.listEssays('', []),
          desktopApi.listEssayTags(),
        ]);
        setEssays(loadedEssays);
        setAvailableTags(loadedTags);
      } catch (error) {
        notify({ tone: 'error', title: '应用初始化失败', detail: getErrorMessage(error) });
      } finally {
        setLoading(false);
      }
    };
    void bootstrap();
  }, [notify]);

  useEffect(() => {
    if (!settings) return;
    const timeout = window.setTimeout(() => void refreshEssays(query, selectedTags), 180);
    return () => window.clearTimeout(timeout);
  }, [query, selectedTags, refreshEssays, settings]);

  const navigate = (next: Screen) => {
    if (next !== 'review') setActiveEssay(null);
    if (next !== 'conversations') setConversationEssay(null);
    setScreen(next);
    if (next === 'library') void refreshEssays(query, selectedTags);
  };

  const toggleSidebar = () => {
    setSidebarCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem('yifan-sidebar-collapsed', String(next));
      return next;
    });
  };

  const changeTheme = (next: ThemeMode) => {
    setTheme(next);
    window.localStorage.setItem('yifan-theme', next);
  };

  const openEssay = async (essayId: string) => {
    setLoading(true);
    try {
      const detail = await desktopApi.loadEssay(essayId);
      setActiveEssay(detail);
      setActiveEssaySaved(true);
      setScreen('review');
    } catch (error) {
      notify({ tone: 'error', title: '无法打开作文', detail: getErrorMessage(error) });
    } finally {
      setLoading(false);
    }
  };

  if (!settings) {
    return <div className="boot-screen"><LoaderCircle className="spin" /><span>正在打开本地文库…</span></div>;
  }

  return (
    <main className={`app-shell theme-${theme} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <div className="ambient-grid" />
      <Sidebar
        screen={screen}
        settings={settings}
        collapsed={sidebarCollapsed}
        onToggle={toggleSidebar}
        onNavigate={navigate}
      />
      <div className="content-shell">
        {screen === 'library' ? (
          <LibraryScreen
            essays={essays}
            commonTags={settings.commonTags}
            availableTags={availableTags}
            selectedTags={selectedTags}
            query={query}
            loading={loading}
            onQueryChange={setQuery}
            onTagsChange={setSelectedTags}
            onCreate={() => setScreen('new')}
            onOpen={(id) => void openEssay(id)}
            onConversations={(essay) => {
              setConversationEssay(essay);
              setScreen('conversations');
            }}
            notify={notify}
            onDeleted={(id) => {
              if (activeEssay?.metadata.id === id) setActiveEssay(null);
              void refreshEssays(query, selectedTags);
              void refreshTags();
            }}
          />
        ) : null}
        {screen === 'new' ? (
          <NewEssayScreen
            canReview={settings.hasApiKey}
            commonTags={settings.commonTags}
            availableTags={availableTags}
            onSaved={() => { void refreshEssays(query, selectedTags); void refreshTags(); }}
            onReview={(detail) => { setActiveEssay(detail); setActiveEssaySaved(false); setScreen('review'); }}
            onNeedSettings={() => setScreen('settings')}
            notify={notify}
          />
        ) : null}
        {screen === 'review' && activeEssay ? (
          <ReviewScreen
            initial={activeEssay}
            initialSaved={activeEssaySaved}
            commonTags={settings.commonTags}
            availableTags={availableTags}
            onBack={() => navigate('library')}
            onTagsChanged={() => { void refreshEssays(query, selectedTags); void refreshTags(); }}
            notify={notify}
          />
        ) : null}
        {screen === 'settings' ? (
          <SettingsScreen
            initial={settings}
            theme={theme}
            onThemeChange={changeTheme}
            onSaved={(next) => { setSettings(next); void refreshEssays(query, selectedTags); void refreshTags(); }}
            notify={notify}
          />
        ) : null}
        {screen === 'conversations' && conversationEssay ? (
          <ConversationScreen
            essay={conversationEssay}
            onBack={() => navigate('library')}
            notify={notify}
          />
        ) : null}
      </div>

      <AppUpdateNotice />

      {toast ? (
        <output className={`toast is-${toast.tone}`}>
          {toast.tone === 'success' ? <CheckCircle2 /> : <X />}
          <div><strong>{toast.title}</strong>{toast.detail ? <span>{toast.detail}</span> : null}</div>
        </output>
      ) : null}
    </main>
  );
}
