<script setup>
import { ref, getCurrentInstance } from 'vue'
const api = getCurrentInstance()?.appContext.config.globalProperties.$pluginApi
const title = ref('')
const count = ref(0)
async function loadVars() {
  const vars = await api.requestVars(['title', 'accentColor', 'messageContent'])
  title.value = vars.title ?? 'null'
}
</script>

<template>
  <div class="vue-dir-demo">
    <h3>Vue 目录编译示例</h3>
    <button @click="count++; api?.toast('点击 ' + count)">点击 {{ count }}</button>
    <button @click="loadVars">读取 DLL 渲染变量</button>
    <p>title: {{ title || 'null' }}｜messageContent: null（非白名单）</p>
  </div>
</template>

<style>
.vue-dir-demo { padding: 12px; color: #e8eaed; }
.vue-dir-demo button { margin-right: 6px; padding: 4px 8px; background: #242424; color: #e8eaed; border: 1px solid #5e5e5e; border-radius: 4px; cursor: pointer; }
</style>
