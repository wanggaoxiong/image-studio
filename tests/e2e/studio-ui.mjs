// Shared UI interactions follow the compact toolbar, not hidden renderer state.
export async function projectMenu(page){const trigger=page.locator('.studio-appbar .project-switcher');if(await trigger.getAttribute('aria-expanded')!=='true')await trigger.click()}
export async function projectAction(page,name){await projectMenu(page);await page.getByRole('button',{name,exact:true}).click()}
export async function renameProject(page,name){await projectAction(page,'重命名项目');await page.getByLabel('项目名称',{exact:true}).fill(name);await page.getByRole('button',{name:'保存名称',exact:true}).click();await page.getByRole('dialog',{name:'重命名项目',exact:true}).waitFor({state:'hidden'})}
export async function saveProject(page){await page.keyboard.press(process.platform==='darwin'?'Meta+s':'Control+s')}
export async function switchProject(page,id){await projectMenu(page);await page.getByLabel('打开项目',{exact:true}).selectOption(id)}
export async function currentProjectId(page){await projectMenu(page);const id=await page.getByLabel('打开项目',{exact:true}).inputValue();await page.keyboard.press('Escape');return id}
export async function connectionMenu(page){const trigger=page.locator('.appbar-right .connection-menu');if(await trigger.getAttribute('aria-expanded')!=='true')await trigger.click()}
export async function connectionSettings(page){await connectionMenu(page);await page.getByRole('button',{name:'连接设置',exact:true}).click()}
export async function workAction(page,name){if(name==='交付导出'||name==='下载原始结果'||name==='打包当前原图+结果')await page.getByRole('button',{name:'导出 ⌄',exact:true}).click();else await page.getByRole('button',{name:'更多操作',exact:true}).click();await page.getByRole('button',{name,exact:true}).click()}
export async function openTemplates(page){if(!await page.getByRole('dialog',{name:'工作模板',exact:true}).count())await page.getByRole('button',{name:'工作模板',exact:true}).click();await page.getByRole('dialog',{name:'工作模板',exact:true}).waitFor()}
export async function closeTemplates(page){if(await page.getByRole('dialog',{name:'工作模板',exact:true}).count())await page.getByRole('button',{name:'关闭模板',exact:true}).click()}
