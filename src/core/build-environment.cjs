/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs=require('node:fs/promises'),path=require('node:path');
function validateEnvironment(input={}){
 const result={};
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length>60)throw new Error('环境变量必须是 JSON 对象');
 for(const [key,value]of Object.entries(input)){if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)||typeof value!=='string'||value.length>8192||value.includes('\0')||['HOME','CODEX_HOME','USERPROFILE','SystemRoot','ComSpec','COMSPEC'].includes(key))throw new Error('构建环境变量无效');result[key]=value;}
 return result;
}
function validateAdvanced(input){
 const result={};
 if(input.environment!==undefined)result.environment=validateEnvironment(input.environment);
 if(input.timeoutSeconds!==undefined){if(!Number.isInteger(input.timeoutSeconds)||input.timeoutSeconds<1||input.timeoutSeconds>86400)throw new Error('任务超时必须为 1–86400 秒');result.timeoutSeconds=input.timeoutSeconds;}
 if(input.cmake!==undefined){
  if(!input.cmake||typeof input.cmake!=='object')throw new Error('CMake 配置无效');
  const config={};
  for(const key of ['configurePreset','buildPreset','buildDirectory','buildType','toolchainFile','cCompiler','cxxCompiler','target']){
   const value=input.cmake[key]??'';if(typeof value!=='string'||value.length>1024||/[\0\r\n]/.test(value))throw new Error('CMake 配置无效');config[key]=value;
  }
  if(!['','Debug','Release','RelWithDebInfo','MinSizeRel'].includes(config.buildType))throw new Error('CMake 构建类型无效');
  for(const key of ['buildDirectory','toolchainFile']){const value=config[key];if(value&&(path.isAbsolute(value)||/^[A-Za-z]:/.test(value)||value.split(/[\\/]/).includes('..')))throw new Error('构建目录和工具链文件必须位于项目内');}
  result.cmake=config;
 }
 return result;
}
function quote(value,platform=process.platform){
 if(platform==='win32'){if(/["%!^&|<>]/.test(value))throw new Error('Windows 构建参数含不支持的 Shell 字符');return '"'+value+'"';}
 return "'"+value.replace(/'/g,"'\\''")+"'";
}
function cmakeCommand(config,platform=process.platform){
 const c=config.cmake;if(!c)return config.build;
 const q=value=>quote(value,platform);
 let configure=['cmake'];
 if(c.configurePreset)configure.push('--preset',q(c.configurePreset));else configure.push('-S','.','-B',q(c.buildDirectory||'build'));
 configure.push(q('-DCMAKE_EXPORT_COMPILE_COMMANDS=ON'));
 if(c.buildType)configure.push(q('-DCMAKE_BUILD_TYPE='+c.buildType));
 if(c.toolchainFile)configure.push(q('-DCMAKE_TOOLCHAIN_FILE='+c.toolchainFile));
 if(c.cCompiler)configure.push(q('-DCMAKE_C_COMPILER='+c.cCompiler));
 if(c.cxxCompiler)configure.push(q('-DCMAKE_CXX_COMPILER='+c.cxxCompiler));
 const build=['cmake'];
 if(c.buildPreset)build.push('--build','--preset',q(c.buildPreset));else build.push('--build',q(c.buildDirectory||'build'));
 if(c.buildType)build.push('--config',q(c.buildType));
 if(c.target)build.push('--target',q(c.target));
 return configure.join(' ')+' && '+build.join(' ');
}
async function buildEvidence(root,config){
 root=await fs.realpath(root);
 const presets={configure:[],build:[]},visited=new Set();
 async function load(file){
  const absolute=path.resolve(root,file),real=await fs.realpath(absolute).catch(()=>null);if(!real||visited.has(real)||visited.size>=20)return;
  const relative=path.relative(root,real);if(relative.startsWith('..')||path.isAbsolute(relative))return;visited.add(real);
  if((await fs.stat(real)).size>2*1024*1024)return;
  try{const data=JSON.parse(await fs.readFile(real,'utf8'));
   for(const key of ['configure','build'])for(const item of data[key+'Presets']||[])if(item&&typeof item.name==='string'&&!item.hidden)presets[key].push({name:item.name,displayName:item.displayName||item.name,binaryDir:item.binaryDir||'',configurePreset:item.configurePreset||''});
   for(const include of data.include||[])if(typeof include==='string'&&!include.includes('$'))await load(path.relative(root,path.resolve(path.dirname(real),include)));
  }catch{}
 }
 await load('CMakePresets.json');await load('CMakeUserPresets.json');
 const directory=config.cmake?.buildDirectory||'build';
 const candidates=[path.join(directory,'compile_commands.json'),'compile_commands.json'];
 let compilationDatabase=null;
 for(const name of candidates){
  const real=await fs.realpath(path.resolve(root,name)).catch(()=>null);if(!real)continue;
  const relative=path.relative(root,real);if(relative.startsWith('..')||path.isAbsolute(relative)||(await fs.stat(real)).size>8*1024*1024)continue;
  try{const data=JSON.parse(await fs.readFile(real,'utf8'));if(!Array.isArray(data))continue;const units=[];
   for(const entry of data){if(typeof entry?.file!=='string'||typeof entry.directory!=='string')continue;const directory=await fs.realpath(path.resolve(root,entry.directory)).catch(()=>path.resolve(root,entry.directory));const file=path.resolve(directory,entry.file),rel=path.relative(root,file);if(rel.startsWith('..')||path.isAbsolute(rel))continue;
    units.push({file:rel.split(path.sep).join('/'),directory:entry.directory,arguments:Array.isArray(entry.arguments)?entry.arguments.slice(0,80).map(String):undefined,command:typeof entry.command==='string'?entry.command.slice(0,4000):undefined});if(units.length>=100)break;}
   compilationDatabase={path:name,total:data.length,units};break;
  }catch{}
 }
 return {presets,compilationDatabase};
}
module.exports={validateAdvanced,validateEnvironment,cmakeCommand,buildEvidence,quote};
