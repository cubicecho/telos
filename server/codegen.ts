import type { CodegenConfig } from '@graphql-codegen/cli';

// Two schemas, each output with its own, so neither's types leak into the other's.
//
// Telos's own: the SDL src/graphql/write-schema.ts writes from the Drizzle tables, so
// `npm run codegen` regenerates both halves and the resolver types can never drift from
// the schema the server actually serves.
//
// GitHub's: its public schema, vendored at src/github/schema.docs.graphql
// (`npm run github:schema` refreshes it). The operations the sync sends are typed from
// it, so each asks for exactly the fields it names and a query GitHub would refuse fails
// here instead.
const config: CodegenConfig = {
  importExtension: '.ts',
  generates: {
    './__generated__/resolvers.ts': {
      schema: './__generated__/schema.graphql',
      plugins: ['typescript', 'typescript-resolvers'],
      config: {
        inputMaybeValue: 'T | null | undefined',
        contextType: '../src/core/context.ts#Context',
        useTypeImports: true,
        scalars: {
          UUID: 'string',
          DateTime: 'Date',
          JSON: 'unknown',
        },
        // A table's type resolves from its row (db/src/models), not the full
        // object: drizzle-graphql resolves its relations, so a resolver
        // returning one, or reading one as its parent, has the row.
        mappers: {
          User: '@telos/db/schema#User',
          Agent: '@telos/db/schema#Agent',
          ProjectLabel: '@telos/db/schema#ProjectLabel',
          TodoEvent: '@telos/db/schema#TodoEvent',
          TodoDependency: '@telos/db/schema#TodoDependency',
          Run: '@telos/db/schema#Run',
          TodoLabel: '@telos/db/schema#TodoLabel',
          Lane: '@telos/db/schema#Lane',
          McpServer: '@telos/db/schema#McpServer',
          Project: '@telos/db/schema#Project',
          BoardTemplate: '@telos/db/schema#BoardTemplate',
          Todo: '@telos/db/schema#Todo',
          Artifact: '@telos/db/schema#Artifact',
          Label: '@telos/db/schema#Label',
          TodoNote: '@telos/db/schema#TodoNote',
        },
        mapperTypeSuffix: 'Row',
        // Resolvers see an enum's server value (`handedBack`), not its wire
        // name (`HANDED_BACK`): src/core/enums.ts translates between the two.
        enumValues: {
          WorkState: '../src/core/enums.ts#WorkState',
          HandBack: '../src/core/enums.ts#HandBack',
          McpProbeStatus: '../src/core/enums.ts#McpProbeStatus',
          McpSecretKind: '../src/core/enums.ts#McpSecretKind',
          ChangeEntity: '../src/core/enums.ts#ChangeEntity',
          RunOutcome: '../src/core/enums.ts#RunOutcome',
          RunEventKind: '../src/core/enums.ts#RunEventKind',
          SsoSource: '../src/core/enums.ts#SsoSource',
          AiMode: '../src/core/enums.ts#AiMode',
        },
        avoidOptionals: {
          // Use `null` for nullable fields instead of optionals
          field: true,
          // Allow nullable input fields to remain unspecified
          inputValue: false,
        },
      },
    },
    './__generated__/github/': {
      schema: './src/github/schema.docs.graphql',
      documents: ['./src/github/**/*.ts'],
      preset: 'client',
      presetConfig: { fragmentMasking: false },
      config: {
        avoidOptionals: { field: true },
        useTypeImports: true,
        skipTypeNameForRoot: true,
        defaultScalarType: 'unknown',
        // As JSON carries them: GitHub's timestamps and URLs are strings.
        scalars: { DateTime: 'string', URI: 'string', HTML: 'string', BigInt: 'string' },
      },
    },
  },
};

export default config;
