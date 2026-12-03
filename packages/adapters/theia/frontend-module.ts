import { ContainerModule } from '@theia/core/shared/inversify';
import { MCPFrontendContribution } from '@theia/ai-mcp-server/lib/browser/mcp-frontend-contribution.js';
import { RemoteConnectionProvider, ServiceConnectionProvider } from '@theia/core/lib/browser/messaging/service-connection-provider';
import { WorkspaceScope, scopePath } from '../../permissions/scope.js';
import { TheiaContribution } from './theia-contribution.js';

export default new ContainerModule(bind => {
  bind(WorkspaceScope).toDynamicValue(ctx => ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider).createProxy<WorkspaceScope>(scopePath)).inSingletonScope();
  bind(TheiaContribution).toSelf().inSingletonScope();
  bind(MCPFrontendContribution).toService(TheiaContribution);
});
