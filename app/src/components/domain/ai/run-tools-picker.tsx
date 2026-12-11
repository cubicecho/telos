import { useQuery } from '@apollo/client';
import { useState } from 'react';
import { View } from 'react-native';
import { DialogLayout } from '@/components/dialog-layout';
import { SettingRow } from '@/components/setting-row';
import { Button } from '@/components/ui/button';
import { LoadState } from '@/components/ui/load-failure';
import { McpToolsDocument } from '@/lib/graphql';
import { type DoorTool, ToolSwitchList } from './tool-switch-list';

/**
 * Whether a run has a tool. Null is the run default: every read, todos'
 * dependencies, notes and recording artifacts; what the door adds later
 * follows it. A list is exactly the tools that are off.
 */
const isOnFor = (toolsOff: readonly string[] | null) => (tool: DoorTool) =>
  toolsOff === null ? tool.runDefault : !toolsOff.includes(tool.name);

/**
 * One line on which tools runs have, for the row the dialog opens from.
 *
 * @param tools - The tools a run may have, in door order.
 * @param toolsOff - The AI config's list, or null for the defaults.
 * @returns The line.
 */
export function runToolsSummary(tools: readonly DoorTool[], toolsOff: readonly string[] | null): string {
  if (toolsOff === null) return 'The defaults: runs read the board, add todos and leave notes.';
  const on = tools.filter(isOnFor(toolsOff));
  if (on.length === tools.length) return 'Every tool is on.';
  const readOnly = tools.filter((tool) => !tool.writes);
  if (on.length === readOnly.length && on.every((tool) => !tool.writes)) return 'Read only.';
  return `${on.length} of ${tools.length} tools on.`;
}

/**
 * Which of telos's own tools runs have: a line saying so, and a dialog with a
 * switch per tool of the MCP door, as a key has (api-key-manager.tsx). The
 * switches change the form's value, which is saved with the rest of the AI
 * config.
 *
 * A tool no run may have (`answer_todo`: a run could unblock itself) is not
 * shown. Whatever is switched on, a run writes only its own todo's tree and
 * what it made, and never moves, archives or deletes its own todo.
 */
export function RunToolsPicker({
  toolsOff,
  onChange,
}: {
  toolsOff: string[] | null;
  onChange: (toolsOff: string[] | null) => void;
}) {
  const query = useQuery(McpToolsDocument);
  const tools = (query.data?.mcpTools ?? []).filter((tool) => tool.forRuns);
  const [choosing, setChoosing] = useState(false);
  const isOn = isOnFor(toolsOff);

  /** Keeps the tools `on` leaves off, in door order, dropping names the door no longer has. */
  function keep(on: (tool: DoorTool) => boolean) {
    onChange(tools.filter((tool) => !on(tool)).map((tool) => tool.name));
  }

  return (
    <>
      <SettingRow
        title="Telos tools for runs"
        description={tools.length === 0 ? undefined : runToolsSummary(tools, toolsOff)}
        actionSlot={<Button variant="outline" size="sm" onPress={() => setChoosing(true)} content="Choose tools…" />}
      />
      <DialogLayout
        open={choosing}
        onOpenChange={setChoosing}
        title="Telos tools for runs"
        description="Saved with the AI config. Whatever is on, a run changes only its own todo, the todos under it and the ones it made, and its todo's lane is decided when the run finishes."
        footerActionsSlot={<Button onPress={() => setChoosing(false)} content="Done" />}
        contentSlot={
          <View className="gap-4">
            <LoadState query={query} what="the MCP tools" count={tools.length} emptySlot={null} />
            {tools.length === 0 ? null : (
              <View className="flex-row flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={toolsOff === null}
                  onPress={() => onChange(null)}
                  content="Defaults"
                />
                <Button variant="outline" size="sm" onPress={() => keep((tool) => !tool.writes)} content="Read only" />
                <Button variant="outline" size="sm" onPress={() => onChange([])} content="All on" />
              </View>
            )}
            <ToolSwitchList
              tools={tools}
              isOn={isOn}
              onFlip={(name, on) => keep((tool) => (tool.name === name ? on : isOn(tool)))}
            />
          </View>
        }
      />
    </>
  );
}
