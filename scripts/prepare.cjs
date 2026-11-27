#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {root,outsideSkill}=require('./common.cjs');
function prepare(destination){
  const target=outsideSkill(destination);
  fs.mkdirSync(target,{recursive:true});
  fs.cpSync(path.join(root,'assets'),path.join(target,'assets'),{recursive:true});
  fs.cpSync(path.join(root,'scripts'),path.join(target,'scripts'),{recursive:true,
    filter:file=>!file.endsWith('.py')&&!file.endsWith('__pycache__')});
  return target;
}
if(require.main===module){
  try{
    if(process.argv.length!==3) throw new Error('Usage: prepare.cjs WORKING_SKILL_DIRECTORY');
    console.log(prepare(process.argv[2]));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={prepare};
