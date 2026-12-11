import { View } from 'react-native';
import type { McpToolsQuery } from '@/__generated__/graphql';
import { Field, FieldContent, FieldDescription, FieldLegend, FieldSet, FieldTitle } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';

/** One tool of the MCP door, as Settings lists it. */
export type DoorTool = McpToolsQuery['mcpTools'][number];

/**
 * The door's tools as switches, readers first and then writers, each with the
 * first line of what it does. Whose switches they are, and when a flip is
 * saved, is the caller's: an API key saves each flip, the AI config with its
 * form.
 *
 * @param tools - The tools to list, in door order.
 * @param isOn - Whether a tool is on.
 * @param onFlip - Told the tool's name and whether it is now on.
 * @param disabled - Whether the switches are held while a save is under way.
 */
export function ToolSwitchList({
  tools,
  isOn,
  onFlip,
  disabled = false,
}: {
  tools: readonly DoorTool[];
  isOn: (tool: DoorTool) => boolean;
  onFlip: (name: string, on: boolean) => void;
  disabled?: boolean;
}) {
  const groups = [
    { legend: 'Reading', tools: tools.filter((tool) => !tool.writes) },
    { legend: 'Writing', tools: tools.filter((tool) => tool.writes) },
  ];
  return (
    <View className="gap-6">
      {groups.map((group) =>
        group.tools.length === 0 ? null : (
          <FieldSet key={group.legend} className="gap-3">
            <FieldLegend variant="label">{group.legend}</FieldLegend>
            {group.tools.map((tool) => (
              <Field key={tool.name} orientation="horizontal">
                <Switch
                  checked={isOn(tool)}
                  onCheckedChange={(on) => onFlip(tool.name, on)}
                  disabled={disabled}
                  accessibilityLabel={tool.name}
                />
                <FieldContent>
                  <FieldTitle className="font-mono">{tool.name}</FieldTitle>
                  <FieldDescription numberOfLines={2}>{tool.description.split('\n')[0]}</FieldDescription>
                </FieldContent>
              </Field>
            ))}
          </FieldSet>
        ),
      )}
    </View>
  );
}
