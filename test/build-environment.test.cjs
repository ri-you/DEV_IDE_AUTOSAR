/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {validateAdvanced,cmakeCommand,buildEvidence}=require('../src/core/build-environment.cjs');
test('CMake commands quote preset names and compiler settings, and validate project-relative paths',()=>{
 const config={cmake:validateAdvanced({cmake:{configurePreset:'debug',buildPreset:'debug-build',buildDirectory:'out/build',buildType:'Debug',toolchainFile:'cmake/arm toolchain.cmake',cCompiler:'arm-none-eabi-gcc',target:'app'}}).cmake};
 const command=cmakeCommand(config,'darwin');assert.match(command,/--preset 'debug'/);assert.match(command,/--build --preset 'debug-build'/);assert.match(command,/-DCMAKE_TOOLCHAIN_FILE=cmake\/arm toolchain.cmake/);assert.match(command,/COMPILE_COMMANDS/);
 assert.throws(()=>validateAdvanced({cmake:{buildDirectory:'../outside'}}));assert.throws(()=>validateAdvanced({environment:{HOME:'/bad'}}));assert.throws(()=>validateAdvanced({timeoutSeconds:0}));
});
test('discovers included CMake presets and compilation database without reading outside project',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-cmake-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.mkdir(path.join(root,'build'));
 await fs.writeFile(path.join(root,'CMakePresets.json'),JSON.stringify({include:['extra.json'],configurePresets:[{name:'debug',binaryDir:'${sourceDir}/build'},{name:'hidden',hidden:true}],buildPresets:[{name:'build-debug',configurePreset:'debug'}]}));await fs.writeFile(path.join(root,'extra.json'),JSON.stringify({configurePresets:[{name:'release'}]}));
 await fs.writeFile(path.join(root,'build','compile_commands.json'),JSON.stringify([{directory:root,file:'src/main.c',arguments:['cc','-DTEST','src/main.c']},{directory:'/outside',file:'secret.c',command:'cc secret.c'}]));
 const data=await buildEvidence(root,{});assert.deepEqual(data.presets.configure.map(x=>x.name),['debug','release']);assert.equal(data.compilationDatabase.units.length,1);assert.equal(data.compilationDatabase.units[0].file,'src/main.c');
});
