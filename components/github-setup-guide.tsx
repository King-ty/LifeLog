'use client';
import { useI18n } from '@/components/i18n-provider';

import { useState, type ReactNode } from 'react';
import { BookOpen, ChevronDown, ExternalLink } from 'lucide-react';
import { getPlatform } from '@/lib/platform';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
  const { tr } = useI18n();

  return (
    <a
      className="github-guide-link"
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      {children}
      <ExternalLink size={13} aria-hidden="true" />
      <span className="sr-only">
        {getPlatform().kind !== 'web'
          ? tr('（在浏览器中打开）')
          : tr('（在新标签页打开）')}
      </span>
    </a>
  );
}

export function GitHubSetupGuide({
  provider = 'github',
}: {
  provider?: 'github' | 'gitee';
}) {
  const { tr } = useI18n();

  const [open, setOpen] = useState(false);

  if (provider === 'gitee')
    return (
      <Collapsible className="github-guide" open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="github-guide-trigger" type="button">
          <BookOpen size={18} aria-hidden="true" />
          <span className="github-guide-heading">
            <strong>{tr('Gitee 配置教程')}</strong>
            <span>{tr('从创建数据仓库到第一次同步')}</span>
          </span>
          <span className="github-guide-toggle">
            {open ? tr('收起') : tr('展开')}
          </span>
          <ChevronDown
            size={17}
            aria-hidden="true"
            className={
              open ? 'github-guide-chevron is-open' : 'github-guide-chevron'
            }
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="github-guide-body">
            <ol className="leading-7 p-4">
              <li>
                {tr('创建私有数据仓库，勾选初始化 README，并确认分支名称。')}
                <GuideLink href="https://gitee.com/projects/new">
                  {tr('创建 Gitee 仓库')}
                </GuideLink>
              </li>
              <li>
                {tr(
                  '在 Gitee 设置中创建私人令牌，只勾选 projects 权限。此权限可能访问账号下多个仓库，请妥善保管。',
                )}
                <GuideLink href="https://gitee.com/profile/personal_access_tokens">
                  {tr('创建 Gitee 令牌')}
                </GuideLink>
              </li>
              <li>
                {tr(
                  '填写仓库网址中的所有者、仓库名和已有分支，保存连接后同步。令牌不会进入记录或备份。',
                )}
              </li>
            </ol>
          </div>
        </CollapsibleContent>
      </Collapsible>
    );
  return (
    <Collapsible className="github-guide" open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="github-guide-trigger" type="button">
        <BookOpen size={18} aria-hidden="true" />
        <span className="github-guide-heading">
          <strong>{tr('GitHub 配置教程')}</strong>
          <span>{tr('从创建数据仓库到第一次同步')}</span>
        </span>
        <span className="github-guide-toggle">
          {open ? tr('收起') : tr('展开')}
        </span>
        <ChevronDown
          size={17}
          className={
            open ? 'github-guide-chevron is-open' : 'github-guide-chevron'
          }
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="github-guide-body">
          <p className="github-guide-intro">
            {tr(
              '这里连接的是保存你个人时间记录的数据仓库。仅在本机记录时，无需配置。',
            )}
          </p>
          <ol className="github-guide-steps">
            <li>
              <span className="github-guide-number" aria-hidden="true">
                1
              </span>
              <div>
                <h3>{tr('准备一个私有数据仓库')}</h3>
                <p>
                  {tr('仓库可命名为 ')}
                  <code>timeflow-data</code>
                  {tr(
                    '，可见性选 Private（私有）， 并添加 README，让默认分支已有一次提交。已经有数据仓库可跳过这一步。',
                  )}
                </p>
                <GuideLink href="https://github.com/new">
                  {tr('创建 GitHub 仓库')}
                </GuideLink>
              </div>
            </li>
            <li>
              <span className="github-guide-number" aria-hidden="true">
                2
              </span>
              <div>
                <h3>{tr('创建细粒度访问令牌')}</h3>
                <p>
                  {tr(
                    '打开 Fine-grained token 创建页面，名称填 TimeFlow，有效期可先选 30 天，Resource owner 选择你自己的账号。',
                  )}
                </p>
                <p>
                  {tr('Repository access 选择')}{' '}
                  <strong>Only select repositories</strong>
                  {tr('， 然后只选上一步的数据仓库。')}
                </p>
                <GuideLink href="https://github.com/settings/personal-access-tokens/new">
                  {tr('打开令牌创建页面')}
                </GuideLink>
              </div>
            </li>
            <li>
              <span className="github-guide-number" aria-hidden="true">
                3
              </span>
              <div>
                <h3>{tr('选择 Contents 读写权限')}</h3>
                <p>{tr('在仓库权限的选择窗口中，按下面的顺序操作：')}</p>
                <div className="github-guide-permission">
                  <span>
                    {tr('搜索 ')}
                    <code>Contents</code>
                  </span>
                  <span aria-hidden="true">→</span>
                  <span>{tr('勾选 Contents')}</span>
                  <span aria-hidden="true">→</span>
                  <span>
                    {tr('访问级别选 ')}
                    <strong>Read and write</strong>
                    {tr('（读写）')}
                  </span>
                </div>
                <p>
                  {tr(
                    'Secrets、Variables、Webhooks、Secret scanning 都不用选， 其余权限保持默认。然后生成令牌并复制。',
                  )}
                </p>
              </div>
            </li>
            <li>
              <span className="github-guide-number" aria-hidden="true">
                4
              </span>
              <div>
                <h3>{tr('回到下方表单，保存并同步')}</h3>
                <p>
                  {tr('假设仓库地址是')}{' '}
                  <code>https://github.com/your-name/timeflow-data</code>：
                </p>
                <dl className="github-guide-fields">
                  <div>
                    <dt>{tr('仓库所有者')}</dt>
                    <dd>
                      <code>your-name</code>
                    </dd>
                  </div>
                  <div>
                    <dt>{tr('仓库名称')}</dt>
                    <dd>
                      <code>timeflow-data</code>
                    </dd>
                  </div>
                  <div>
                    <dt>{tr('分支')}</dt>
                    <dd>
                      <code>main</code>
                      {tr('，以仓库实际分支为准')}
                    </dd>
                  </div>
                </dl>
                <p>
                  {tr(
                    '在“访问令牌”里粘贴刚才的令牌，点击“保存连接”，默认会自动同步。也可以点击“立即同步”。 新设备会自动合并本机与仓库的记录，并保留合并前副本，不需要先从仓库载入。',
                  )}
                </p>
              </div>
            </li>
          </ol>
          <div className="github-guide-footer">
            <p>
              {getPlatform().kind !== 'web'
                ? tr(
                    '默认把令牌保存到设备安全存储，重新打开后继续同步；可取消勾选或随时清除。',
                  )
                : tr(
                    '默认在此浏览器记住令牌，重新打开后继续同步；可取消勾选或随时清除。',
                  )}
              {tr(
                '令牌不会进入记录、备份或 Git 仓库，请勿放入源码或聊天消息。',
              )}
            </p>
            <GuideLink href="https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens#creating-a-fine-grained-personal-access-token">
              {tr('GitHub 官方完整教程')}
            </GuideLink>
          </div>
          <details className="github-guide-troubleshooting">
            <summary>{tr('连接失败时，检查这几项')}</summary>
            <ul>
              <li>
                {tr(
                  '找不到仓库或分支：核对所有者、仓库名称和分支；确认令牌选中了该仓库，且仓库已有提交。',
                )}
              </li>
              <li>
                {tr('令牌无效或已过期：创建新令牌，并替换表单中的旧令牌。')}
              </li>
              <li>
                {tr(
                  '仓库权限不足：检查 Contents 是否为 Read and write；组织仓库还可能需要管理员批准令牌。',
                )}
              </li>
              <li>
                {tr(
                  '已授权仍无法写入：检查分支保护或仓库规则；如果提示 API 限流，请稍后重试。',
                )}
              </li>
              <li>
                {tr(
                  '提示“另一个工作区”：先导出本机备份，再使用“从仓库载入已有工作区”。',
                )}
              </li>
            </ul>
          </details>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
