/**
 * 通用字典读取与缓存 Hook（阶段 D1）
 *
 * 契约对齐 OmniPG api_v1_platform.v_dict_list：
 * - 显式携带 status=eq.true 过滤主表启用状态
 * - 组织级覆盖全局优先级（organization_id !== null 优先，否则回退 organization_id === null，严禁合并）
 * - 模块级 Map 内存缓存（TTL 5 分钟）+ 同 dictName 并发请求去重 + 版本号防陈旧写回
 * - 空字典或请求异常静默降级，返回空列表而不阻塞业务表单手动输入
 */
import {
  computed,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref
} from 'vue'
import { getDictByName, type DictItem, type DictListRow } from '@/api/dict'

export type { DictItem, DictListRow }

export interface UseDictOptions {
  /** 是否在初始化及 dictName 变化时立即拉取，默认 true */
  immediate?: boolean
  /** 可选自定义请求函数（主要用于单元测试注入，默认走 getDictByName） */
  fetcher?: (dictName: string) => Promise<DictListRow[]>
}

export interface UseDictReturn {
  items: Ref<DictItem[]>
  defaultItem: ComputedRef<DictItem | undefined>
  dictLabel: Ref<string>
  loading: Ref<boolean>
  error: Ref<Error | null>
  /** 强制失效当前 dictName 缓存并重新拉取 */
  refresh: () => Promise<void>
  /** 若缓存有效则同步状态；若已失效或过期则重新拉取 */
  ensureLoaded: () => Promise<void>
}

interface DictCacheEntry {
  items: DictItem[]
  dictLabel: string
  expiresAt: number
}

/** 缓存有效期：5 分钟 */
const DICT_CACHE_TTL_MS = 5 * 60 * 1000

const dictCache = new Map<string, DictCacheEntry>()
const inFlightMap = new Map<string, Promise<DictCacheEntry | null>>()
const keyVersionMap = new Map<string, number>()
let globalVersion = 0

function getKeyVersion(dictName: string): number {
  return (keyVersionMap.get(dictName) ?? 0) + globalVersion
}

function bumpKeyVersion(dictName: string): void {
  keyVersionMap.set(dictName, (keyVersionMap.get(dictName) ?? 0) + 1)
}

function getValidCacheEntry(dictName: string): DictCacheEntry | null {
  const entry = dictCache.get(dictName)
  if (!entry) return null
  if (Date.now() >= entry.expiresAt) {
    dictCache.delete(dictName)
    return null
  }
  return entry
}

/**
 * 从 v_dict_list 返回行中挑选唯一生效的字典行：
 * 优先选用组织级覆写（organization_id !== null），无组织级时回退全局（organization_id === null），
 * 严禁合并两行 items 导致重复。
 */
export function pickEffectiveDictRow(rows: DictListRow[]): DictListRow | undefined {
  if (!Array.isArray(rows) || rows.length === 0) return undefined
  const orgRow = rows.find(
    (row) => row.organization_id !== null && row.organization_id !== undefined
  )
  if (orgRow) return orgRow
  return (
    rows.find((row) => row.organization_id === null || row.organization_id === undefined) ?? rows[0]
  )
}

/**
 * 防御性清洗与排序字典项：
 * 仅保留启用项（item.status !== false）并按 sort_no 升序排列。
 */
export function normalizeDictItems(rawItems: unknown): DictItem[] {
  if (!Array.isArray(rawItems)) return []
  return rawItems
    .filter((item): item is DictItem => {
      if (!item || typeof item !== 'object') return false
      const candidate = item as Partial<DictItem>
      const statusStr = String(candidate.status)
      return candidate.status !== false && statusStr !== 'false' && statusStr !== 'inactive'
    })
    .map((item) => ({ ...item }))
    .sort((a, b) => (a.sort_no ?? 0) - (b.sort_no ?? 0))
}

/**
 * 清除指定 dictName 或全部字典内存缓存，供字典管理页变更后主动失效。
 */
export function invalidateDictCache(dictName?: string): void {
  const normalized = dictName?.trim()
  if (normalized) {
    dictCache.delete(normalized)
    inFlightMap.delete(normalized)
    bumpKeyVersion(normalized)
    return
  }
  dictCache.clear()
  inFlightMap.clear()
  globalVersion += 1
}

/** 判断指定 dictName 是否存在未过期内存缓存 */
export function hasValidDictCache(dictName: string): boolean {
  const normalized = dictName.trim()
  if (!normalized) return false
  return getValidCacheEntry(normalized) !== null
}

async function fetchDictEntry(
  dictName: string,
  fetcher: (name: string) => Promise<DictListRow[]>,
  forceRefresh: boolean
): Promise<DictCacheEntry | null> {
  if (!forceRefresh) {
    const cached = getValidCacheEntry(dictName)
    if (cached) return cached

    const existingFlight = inFlightMap.get(dictName)
    if (existingFlight) return existingFlight
  }

  const startVersion = getKeyVersion(dictName)
  const requestPromise = (async (): Promise<DictCacheEntry | null> => {
    const rows = await fetcher(dictName)
    const row = pickEffectiveDictRow(Array.isArray(rows) ? rows : [])
    const entry: DictCacheEntry = {
      items: row ? normalizeDictItems(row.items) : [],
      dictLabel: row?.dict_label ?? '',
      expiresAt: Date.now() + DICT_CACHE_TTL_MS
    }
    // 若在请求飞跃期间发生过 cache 失效，放弃写回陈旧响应
    if (getKeyVersion(dictName) === startVersion) {
      dictCache.set(dictName, entry)
    }
    return entry
  })().finally(() => {
    if (inFlightMap.get(dictName) === requestPromise) {
      inFlightMap.delete(dictName)
    }
  })

  inFlightMap.set(dictName, requestPromise)
  return requestPromise
}

/**
 * 通用字典读取 Hook
 */
export function useDict(
  dictName: MaybeRefOrGetter<string>,
  options: UseDictOptions = {}
): UseDictReturn {
  const { immediate = true, fetcher = (name: string) => getDictByName(name, { silent: true }) } =
    options

  const items = ref<DictItem[]>([])
  const dictLabel = ref('')
  const loading = ref(false)
  const error = ref<Error | null>(null)
  const defaultItem = computed(() => items.value.find((item) => item.is_default))

  let requestSeq = 0

  const load = async (forceRefresh: boolean): Promise<void> => {
    const currentName = toValue(dictName)?.trim() ?? ''
    const seq = ++requestSeq

    if (!currentName) {
      items.value = []
      dictLabel.value = ''
      error.value = null
      loading.value = false
      return
    }

    if (!forceRefresh) {
      const cached = getValidCacheEntry(currentName)
      if (cached) {
        items.value = cached.items.map((item) => ({ ...item }))
        dictLabel.value = cached.dictLabel
        error.value = null
        loading.value = false
        return
      }
    }

    loading.value = true
    error.value = null
    try {
      const entry = await fetchDictEntry(currentName, fetcher, forceRefresh)
      if (seq !== requestSeq) return
      items.value = entry ? entry.items.map((item) => ({ ...item })) : []
      dictLabel.value = entry?.dictLabel ?? ''
    } catch (err) {
      if (seq !== requestSeq) return
      // 静默降级：清空条目并记录非阻塞错误状态，不向外部抛出异常
      items.value = []
      dictLabel.value = ''
      error.value = err instanceof Error ? err : new Error(String(err))
    } finally {
      if (seq === requestSeq) {
        loading.value = false
      }
    }
  }

  const refresh = async (): Promise<void> => {
    const currentName = toValue(dictName)?.trim() ?? ''
    if (currentName) {
      invalidateDictCache(currentName)
    }
    await load(true)
  }

  const ensureLoaded = async (): Promise<void> => {
    await load(false)
  }

  watch(
    () => toValue(dictName),
    () => {
      void load(false)
    },
    { immediate }
  )

  return {
    items,
    defaultItem,
    dictLabel,
    loading,
    error,
    refresh,
    ensureLoaded
  }
}

export default useDict
