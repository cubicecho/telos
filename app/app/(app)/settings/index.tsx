import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { CardLayout } from '@/components/card-layout';
import { AgentSettings, AiSettings } from '@/components/domain/ai/ai-settings';
import { McpServerManager } from '@/components/domain/ai/mcp-server-manager';
import { PromptSettings } from '@/components/domain/ai/prompt-settings';
import { GithubSettings } from '@/components/domain/github/github-settings';
import { LabelManager } from '@/components/domain/label/label-manager';
import { SsoSettings } from '@/components/domain/sso/sso-pairing';
import { TemplateManager } from '@/components/domain/template/template-manager';
import { PageLayout } from '@/components/page-layout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ThemePicker } from '@/components/ui/theme-picker';
import { PALETTE_PREFERENCES } from '@/components/ui/theme-preference-base';
import { useAi } from '@/lib/ai';

type SettingsTab = 'general' | 'ai' | 'agents' | 'mcp' | 'prompts';

/** Old links' names for a tab: Prompts was Context, when agents were told contexts. */
const RENAMED: Record<string, SettingsTab> = { context: 'prompts' };

/**
 * One card per thing you can change, in tabs: the board's own settings; AI's
 * switches and keys; and, once AI is on, the agents, the MCP servers they
 * reach, and what they are told (the account's agent instructions and its
 * prompts), each a tab of its own. The tab lives in the URL, as the project's view
 * does, so a link can open one. The AI tab is not there at all for someone with
 * nothing in it — AI stays out of sight until the instance has it on — and a
 * link to Agents or MCP servers while AI is off lands on General.
 */
export default function SettingsScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const ai = useAi();
  const open: readonly SettingsTab[] = ai.on ? ['ai', 'agents', 'mcp', 'prompts'] : ai.settings ? ['ai'] : [];
  const asked = (tab && RENAMED[tab]) ?? tab;
  const current: SettingsTab = open.find((name) => name === asked) ?? 'general';

  const general = (
    <View className="gap-6">
      <CardLayout
        level={2}
        title="Theme"
        description="System follows whatever your operating system is set to. A dark-only palette, such as Monokai, keeps the page dark whatever the theme says."
        contentSlot={<ThemePicker palettes={PALETTE_PREFERENCES} />}
      />
      {/* Its own section: the header's "New label" shares the list's state. */}
      <LabelManager />
      <TemplateManager />
      <GithubSettings />
      {/* How people sign in is the instance's, so only an admin sees it. */}
      {ai.admin ? <SsoSettings /> : null}
    </View>
  );

  return (
    <PageLayout
      width="prose"
      title="Settings"
      description="Theme and palette are kept on this device; everything else belongs to your account."
      contentSlot={
        ai.settings ? (
          <Tabs
            value={current}
            // `undefined` rather than `general`, so the default leaves no trace on the URL.
            onValueChange={(next) => router.setParams({ tab: next === 'general' ? undefined : next })}
            className="flex flex-col gap-6"
          >
            <TabsList aria-label="Settings" className="self-start">
              <TabsTrigger value="general">General</TabsTrigger>
              <TabsTrigger value="ai">AI</TabsTrigger>
              {ai.on ? (
                <>
                  <TabsTrigger value="agents">Agents</TabsTrigger>
                  <TabsTrigger value="mcp">MCP servers</TabsTrigger>
                  <TabsTrigger value="prompts">Prompts</TabsTrigger>
                </>
              ) : null}
            </TabsList>
            <TabsContent value="general" className="mt-0">
              {general}
            </TabsContent>
            <TabsContent value="ai" className="mt-0">
              <View className="gap-6">
                <AiSettings />
              </View>
            </TabsContent>
            {ai.on ? (
              <>
                <TabsContent value="agents" className="mt-0">
                  <View className="gap-6">
                    <AgentSettings />
                  </View>
                </TabsContent>
                <TabsContent value="mcp" className="mt-0">
                  <View className="gap-6">
                    <McpServerManager />
                  </View>
                </TabsContent>
                <TabsContent value="prompts" className="mt-0">
                  <PromptSettings />
                </TabsContent>
              </>
            ) : null}
          </Tabs>
        ) : (
          general
        )
      }
    />
  );
}
