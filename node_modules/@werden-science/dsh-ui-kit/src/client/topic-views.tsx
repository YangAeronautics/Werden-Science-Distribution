import type { WerdenUiRegistry } from './werden-ui.ts'
import { StorageSection, TopicIntakeSurface } from './topic-intake/index.tsx'

/** These are topic actions, not additional global screens or host rightbar contributions. */
export function registerTopicViews(registry: WerdenUiRegistry) {
  const removeLibrary = registry.register({
    id: 'linked-sessions', seat: 'topic.sessionLibrary', title: '会话库',
    render: ({ intake }) => intake?.topicId ? <TopicIntakeSurface {...intake} screen="library" /> : null,
  })
  try {
    const removeStorage = registry.register({
      id: 'topic-storage', seat: 'settings.section', title: '工作区与存储',
      render: ({ intake, storageRevision }) => intake ? <StorageSection key={storageRevision} topicId={intake.topicId}
        onManage={() => intake.onNavigate('folders', intake.topicId)} /> : null,
    })
    return () => { removeStorage(); removeLibrary() }
  } catch (error) {
    removeLibrary()
    throw error
  }
}
