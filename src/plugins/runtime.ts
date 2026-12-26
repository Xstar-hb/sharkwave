import { PluginManager } from './pluginManager';

/**
 * Shared live PluginManager singleton synchronized with useLibraryStore.plugins
 * across App, FullScreenStage, PluginSyncModal, and SearchOverlay.
 */
export const sharedPluginManager = new PluginManager();
