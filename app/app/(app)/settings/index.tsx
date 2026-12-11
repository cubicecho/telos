import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { CardLayout } from '@/components/card-layout';
import { AiSettings } from '@/components/domain/ai/ai-settings';
import { ApiKeyManager } from '@/components/domain/ai/api-key-manager';
import { McpServerManager } from '@/components/domain/ai/mcp-server-manager';
import { PromptSettings } from '@/components/domain/ai/prompt-settings';
import { LabelManager } from '@/components/domain/label/label-manager';
import { SsoSettings } from '@/components/domain/sso/sso-pairing';
import { TemplateManager } from '@/components/domain/template/template-manager';
import { PageLayout } from '@/components/page-layout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ThemePicker } from '@/components/ui/theme-picker';
import { PALETTE_PREFERENCES } from '@/components/ui/theme-preference-base';
import { useAi } from '@/lib/ai';

type SettingsTab = 'general' | 'ai' | 'mcp' | 'prompts' | 'keys';

/**
 * Old links' names for a tab: Prompts was Context, when agents were told
 * contexts, and the agents' tab folded into AI as the AI config.
 */
const RENAMED: Record<string, SettingsTab> = { context: 'prompts', agents: 'ai' };

/**
 * One card per thing you can change, in tabs: the board's own settings; AI's
 * switches and its AI config; and, once AI is on, the MCP servers runs reach,
 * what they are told (the base prompt and the lanes' prompts) and the API keys
 * MCP clients sign in with, each a tab of its own. The tab lives in the URL, as the project's view does, so a
 * link can open one. The AI tab is not there at all for someone with nothing
 * in it — AI stays out of sight until the instance has it on — and a link to
 * MCP servers, Prompts or API keys while AI is off lands on General.
 */
export default function SettingsScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const ai = useAi();
  const open: readonly SettingsTab[] = ai.on ? ['ai', 'mcp', 'prompts', 'keys'] : ai.settings ? ['ai'] : [];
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
      {/* How people sign in is the instance's, so only an admin sees it. */}
      {ai.admin ? <SsoSettings /> : null}
    </View>
  );

  return (
    <PageLayout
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
                  <TabsTrigger value="mcp">MCP servers</TabsTrigger>
                  <TabsTrigger value="prompts">Prompts</TabsTrigger>
                  <TabsTrigger value="keys">API keys</TabsTrigger>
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
                <TabsContent value="mcp" className="mt-0">
                  <View className="gap-6">
                    <McpServerManager />
                  </View>
                </TabsContent>
                <TabsContent value="prompts" className="mt-0">
                  <PromptSettings />
                </TabsContent>
                <TabsContent value="keys" className="mt-0">
                  <ApiKeyManager />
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
