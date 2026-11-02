<!-- 角色授权菜单弹窗（055 单表化：授权树 = 菜单树勾选；参考 sharpfort-net-vue：
  大弹窗 + 全部展开/选择/计数工具条 + 仅展示菜单名，按钮节点横向排列；数据范围拆分为独立弹窗）
  性能与正确性：
  - 菜单树对所有角色相同：随组件实例缓存、只取组树所需 4 列，与角色权限并行请求；
    树数据只赋值一次，再次打开只更新勾选，不重渲染整棵树（因此不用 destroy-on-close）
  - check-strictly 原样回显绑定集合：非严格模式勾父目录会连带勾选全部子孙，保存即越权；
    父子联动由 handleNodeCheck 自行实现
  - 节点类名经 treeProps.class 渲染时给出，替代渲染后 DOM 扫描与 :has() 选择器 -->
<template>
  <ElDialog
    :model-value="visible"
    :title="`授权菜单 - ${roleCode}`"
    :width="dialogWidth"
    align-center
    class="role-permission-dialog"
    @update:model-value="emit('update:visible', $event)"
  >
    <div class="permission-content">
      <div class="permission-header">
        <ElSpace>
          <ElButton @click="toggleExpandAll" size="small">
            <template #icon>
              <i :class="isExpandAll ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" />
            </template>
            {{ isExpandAll ? '全部收起' : '全部展开' }}
          </ElButton>
          <ElButton @click="toggleSelectAll" size="small">
            <template #icon>
              <i :class="isSelectAll ? 'ri-checkbox-line' : 'ri-checkbox-blank-line'" />
            </template>
            {{ isSelectAll ? '全部选择' : '取消全选' }}
          </ElButton>
          <ElTag type="info" size="small">已选择 {{ checkedCount }} 项</ElTag>
        </ElSpace>
      </div>

      <ElScrollbar height="60vh" class="permission-tree-scrollbar">
        <ElTree
          ref="treeRef"
          v-loading="loading"
          :data="menuTree"
          show-checkbox
          check-strictly
          node-key="id"
          :default-expand-all="true"
          :props="treeProps"
          class="permission-tree"
          @check="handleNodeCheck"
        />
      </ElScrollbar>
    </div>

    <template #footer>
      <ElButton @click="emit('update:visible', false)">取消</ElButton>
      <ElButton type="primary" :loading="saving" @click="handleSave">保存</ElButton>
    </template>
  </ElDialog>
</template>

<script setup lang="ts">
  import type { ElTree, TreeOptionProps } from 'element-plus'
  import { getMenuTreeNodes, getRolePermissions, setRoleMenus } from '@/api/system-manage'
  import { ElMessage } from 'element-plus'

  const props = defineProps<{
    visible: boolean
    roleCode: string
  }>()

  const emit = defineEmits<{
    (e: 'update:visible', value: boolean): void
    (e: 'submit'): void
  }>()

  const loading = ref(false)
  const saving = ref(false)
  const treeRef = ref<InstanceType<typeof ElTree>>()
  const isExpandAll = ref(true)
  const isSelectAll = ref(false)
  // 树数据交给 ElTree 自建节点模型，无需深层响应式；引用不变即不触发重渲染
  const menuTree = shallowRef<MenuTreeNode[]>([])
  const checkedCount = ref(0)

  /** 响应式弹窗宽度（参考 sharpfort-net-vue） */
  const dialogWidth = computed(() => {
    if (typeof window !== 'undefined') {
      const width = window.innerWidth
      if (width < 768) return '95vw'
      if (width < 1200) return '85vw'
      return '90vw'
    }
    return '1400px'
  })

  interface MenuTreeNode {
    id: string
    label: string
    menu_type: string
    children?: MenuTreeNode[]
  }

  /** 组树所需的菜单行（getMenuTreeNodes 只取这 4 列） */
  type MenuNodeRow = Pick<Api.Menu.MenuAdminNode, 'id' | 'parent_id' | 'menu_name' | 'menu_type'>

  /** 节点类名渲染时给出：按钮节点横排、子级含按钮的节点子容器换行 */
  const treeProps: TreeOptionProps = {
    label: 'label',
    children: 'children',
    class: (data) => {
      const node = data as MenuTreeNode
      const hasButtonChildren = node.children?.some((child) => child.menu_type === 'button')
      return `menu-type-${node.menu_type}${hasButtonChildren ? ' has-button-children' : ''}`
    }
  }

  /** iam_menu 扁平 → 树（前端两遍构建；仅保留名称/类型用于布局） */
  const buildMenuTree = (items: MenuNodeRow[]): MenuTreeNode[] => {
    const nodeMap = new Map<string, MenuTreeNode>()
    items.forEach((item) => {
      nodeMap.set(item.id, {
        id: item.id,
        label: item.menu_name,
        menu_type: item.menu_type,
        children: []
      })
    })
    const roots: MenuTreeNode[] = []
    items.forEach((item) => {
      const node = nodeMap.get(item.id)!
      if (item.parent_id && nodeMap.has(item.parent_id)) {
        const parent = nodeMap.get(item.parent_id)!
        parent.children!.push(node)
      } else {
        roots.push(node)
      }
    })
    return roots
  }

  /**
   * 菜单树缓存（随组件实例存续：角色页内多次打开 / 切换角色只拉角色权限）；
   * parentOf 记录父子关系，供严格模式父子联动补齐祖先
   */
  let menuTreeCache: MenuTreeNode[] | null = null
  const parentOf = new Map<string, string | null>()

  const loadMenuTree = async (): Promise<MenuTreeNode[]> => {
    if (menuTreeCache) return menuTreeCache
    const rows = await getMenuTreeNodes()
    parentOf.clear()
    rows.forEach((row) => parentOf.set(row.id, row.parent_id))
    menuTreeCache = buildMenuTree(rows)
    return menuTreeCache
  }

  /** 勾选变化 → 计数（严格模式无半选，勾选集合即绑定集合） */
  const handleCheck = () => {
    checkedCount.value = treeRef.value?.getCheckedKeys().length ?? 0
  }

  const collectIds = (nodes: MenuTreeNode[], out: string[] = []): string[] => {
    nodes.forEach((node) => {
      out.push(node.id)
      if (node.children?.length) collectIds(node.children, out)
    })
    return out
  }

  /**
   * 严格模式下的父子联动（check-strictly 不再自动联动）：
   * 勾选 → 补齐全部祖先（菜单递归要求父级也绑定）+ 全部子孙；取消 → 取消全部子孙（祖先保留）
   */
  const handleNodeCheck = (data: MenuTreeNode) => {
    const tree = treeRef.value
    if (!tree) return
    const keys = new Set(tree.getCheckedKeys() as string[])
    const descendants = collectIds(data.children ?? [])
    if (keys.has(data.id)) {
      let parentId = parentOf.get(data.id)
      while (parentId) {
        keys.add(parentId)
        parentId = parentOf.get(parentId)
      }
      descendants.forEach((id) => keys.add(id))
    } else {
      descendants.forEach((id) => keys.delete(id))
    }
    // 一次批量更新，避免逐个 setChecked 触发多轮渲染
    tree.setCheckedKeys([...keys])
    handleCheck()
  }

  const loadData = async () => {
    if (!props.roleCode) return
    loading.value = true
    try {
      // 菜单树（有缓存则不请求）与角色权限互不依赖，并行
      const [tree, detail] = await Promise.all([loadMenuTree(), getRolePermissions(props.roleCode)])
      // 只在首次赋值时渲染整棵树；之后同一引用，再次打开不重渲染
      if (menuTree.value !== tree) menuTree.value = tree
      await nextTick()
      // check-strictly：绑定集合原样回显（不会因勾了父目录而连带勾选全部子孙）
      treeRef.value?.setCheckedKeys(detail.menus.map((item) => item.id))
      handleCheck()
    } catch (error) {
      console.error('加载权限数据失败:', error)
      ElMessage.error('加载权限数据失败')
    } finally {
      loading.value = false
    }
  }

  /** 全部展开/收起 */
  const setExpandAll = (expanded: boolean) => {
    isExpandAll.value = expanded
    const nodes = treeRef.value?.store.nodesMap
    if (nodes) {
      for (const key in nodes) {
        nodes[key].expanded = expanded
      }
    }
  }

  const toggleExpandAll = () => setExpandAll(!isExpandAll.value)

  /** 全部选择/取消全选 */
  const toggleSelectAll = () => {
    isSelectAll.value = !isSelectAll.value
    if (isSelectAll.value) {
      treeRef.value?.setCheckedKeys(getAllNodeKeys(menuTree.value))
    } else {
      treeRef.value?.setCheckedKeys([])
    }
    handleCheck()
  }

  const getAllNodeKeys = (nodes: any[]): string[] => {
    const keys: string[] = []
    const traverse = (list: any[]) => {
      list.forEach((n) => {
        keys.push(n.id)
        if (n.children?.length) traverse(n.children)
      })
    }
    traverse(nodes)
    return keys
  }

  /** 保存：严格模式下勾选集合即完整绑定集合（祖先已由 handleNodeCheck 补齐） */
  const handleSave = async () => {
    if (!props.roleCode) return
    saving.value = true
    try {
      const menuIds = (treeRef.value?.getCheckedKeys() ?? []) as string[]

      await setRoleMenus(props.roleCode, menuIds)
      ElMessage.success('权限保存成功')
      emit('update:visible', false)
      emit('submit')
    } catch (error) {
      console.error('保存权限失败:', error)
    } finally {
      saving.value = false
    }
  }

  watch(
    () => props.visible,
    (val) => {
      if (val) {
        // 树实例跨打开复用：上次收起过则恢复全部展开
        if (!isExpandAll.value) setExpandAll(true)
        isSelectAll.value = false
        checkedCount.value = 0
        loadData()
      }
    }
  )
</script>

<style scoped lang="scss">
  .role-permission-dialog {
    :deep(.el-dialog__body) {
      padding: 10px 20px;
    }
  }

  .permission-content {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .permission-header {
    display: flex;
    align-items: center;
    padding: 8px 12px;
    background-color: var(--el-fill-color-light);
    border-radius: 4px;
  }

  .permission-tree-scrollbar {
    padding: 12px;
    background-color: var(--el-bg-color);
    border: 1px solid var(--el-border-color-light);
    border-radius: 4px;
  }

  .permission-tree {
    :deep(.el-tree-node__content) {
      height: 32px;

      &:hover {
        background-color: var(--el-fill-color-light);
      }
    }

    :deep(.el-tree-node__label) {
      font-size: 14px;
    }

    :deep(.el-checkbox) {
      margin-right: 8px;
    }

    :deep(.el-tree-node__expand-icon) {
      font-size: 16px;
    }

    // 按钮类型节点横向排列（类名由 treeProps.class 渲染时给出；参考 sharpfort-net-vue）
    :deep(.el-tree-node.menu-type-button) {
      display: inline-block;
      margin-right: 8px;
      margin-bottom: 4px;
      vertical-align: top;

      .el-tree-node__content {
        width: auto;
        padding-right: 12px;
      }
    }

    // 目录/菜单保持纵向排列（在换行容器中独占一行）
    :deep(.el-tree-node.menu-type-directory),
    :deep(.el-tree-node.menu-type-menu) {
      display: block;
      width: 100%;
    }

    :deep(.el-tree-node__children) {
      padding-left: 24px;
    }

    // 子级含按钮：子容器 flex 换行（替代 :has()，避免整树样式重算）
    :deep(.el-tree-node.has-button-children > .el-tree-node__children) {
      display: flex;
      flex-wrap: wrap;
      gap: 0;
      align-items: flex-start;
    }
  }
</style>
