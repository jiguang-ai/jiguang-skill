import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, openSync, closeSync, fstatSync, realpathSync, readlinkSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { resolveNpmCli } from './npm-runtime.mjs';
import { createSkillUpgrade } from './runtime-upgrade.mjs';
import { plainFile, physicalDirectory, present, autoUpdateControl, verifyReleasePackage,temporaryNpmDownload } from './runtime-files.mjs';

const json=value=>JSON.stringify(value)+'\n';
const hash=value=>createHash('sha256').update(value).digest('hex');
const fail=code=>{throw new Error(code);};
const semver=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;
const maximumPackage=32*1024*1024;

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);


function readMetadata() {
  const value=JSON.parse(plainFile(fileURLToPath(new URL('../reference/runtime-packages.json',import.meta.url))).toString('utf8'));
  if(!record(value)||Object.keys(value).sort().join(',')!=='buildTarget,cliCommand,cliPackage,cliVersion,productVersion,publicInstallEnabled,registry,runtimeDirectory,schemaVersion'||value.schemaVersion!==2||!['release'].includes(value.buildTarget)||value.cliPackage!=='@jiguang_organization/cli'||value.cliCommand!=='jiguang-cli'||value.runtimeDirectory!=='.jiguang-cli'||!semver.test(value.cliVersion)||!semver.test(value.productVersion)||value.registry!=='https://registry.npmjs.org/'||typeof value.publicInstallEnabled!=='boolean')fail('SETUP_METADATA_INVALID');
  return value;
}

function packageAt(directory,name,version) {
  if(!physicalDirectory(path.dirname(directory)))return undefined;
  const manifestFile=path.join(directory,'package.json');
  if(!present(manifestFile))return undefined;
  const manifestBytes=plainFile(manifestFile);
  const manifest=JSON.parse(manifestBytes.toString('utf8'));
  if(manifest.name!==name||manifest.type!=='module'||manifest.version!==version)return undefined;
  const entry=path.join(directory,'dist',name==='@jiguang_organization/product-jpush'?'cli.js':'index.js');
  const entryBytes=plainFile(entry,2*1024*1024);
  const stat=lstatSync(entry);
  const fingerprint=hash(json({entry,device:stat.dev,inode:stat.ino,modifiedAt:stat.mtimeMs,entryDigest:hash(entryBytes),manifestDigest:hash(manifestBytes)}));
  return {directory,entry,fingerprint};
}

function installation(directory,metadata,home) {
  const cli=packageAt(directory,metadata.cliPackage,metadata.cliVersion);
  if(!cli)return undefined;
  const marker=`${path.sep}node_modules${path.sep}`;
  const index=directory.lastIndexOf(marker);
  if(index<0)return undefined;
  const modules=directory.slice(0,index+marker.length-1);
  const roots=[path.join(home,'.jiguang-cli','data','products','node_modules'),modules];
  // 与宿主一致：优先存在的产品位置不兼容时停止，不悄悄绕过它。
  for(const root of roots){
    const candidate=path.join(root,'@jiguang_organization/product-jpush');
    if(!present(candidate))continue;
    const product=packageAt(candidate,'@jiguang_organization/product-jpush',metadata.productVersion);
    return product?{directory:cli.directory,productDirectory:product.directory,entry:cli.entry,fingerprint:hash(json([cli.fingerprint,product.fingerprint]))}:undefined;
  }
  return undefined;
}

function existingDirectories(environment,metadata) {
  const result=[];
  for(const directory of (environment.PATH??'').split(path.delimiter).filter(Boolean)){
    if(!path.isAbsolute(directory))continue;
    if(process.platform==='win32'){
      try{
        if(!present(path.join(directory,metadata.cliCommand+'.cmd')))continue;
        const full=path.resolve(directory);
        const chain=[];
        for(let cursor=full;cursor!==path.dirname(cursor);cursor=path.dirname(cursor))chain.push(cursor);
        if(chain.some(component=>{const stat=lstatSync(component);return stat.isSymbolicLink()||!stat.isDirectory();}))continue;
        // 各层均非链接后，按 Node 的物理路径拼写展开 Windows 短文件名。
        const canonical=realpathSync.native(full);
        result.push(path.join(canonical,'node_modules',metadata.cliPackage));
      }catch{ /* 单个 PATH 条目失效时继续检查后面的候选。 */ }
    }else{
      const executable=path.join(directory,metadata.cliCommand);
      if(!present(executable))continue;
      try{
        const entry=realpathSync(executable);
        if(path.basename(entry)==='index.js'&&path.basename(path.dirname(entry))==='dist')result.push(path.dirname(path.dirname(entry)));
      }catch{ /* 其它来源的同名命令不执行。 */ }
    }
  }
  return [...new Set(result)];
}

function releaseBundle(directory,metadata) {
  const root=path.resolve(directory);
  if(realpathSync(root)!==root||!lstatSync(root).isDirectory())fail('SETUP_BUNDLE_UNSAFE');
  const manifestFile=path.join(root,'release-manifest.json');
  // 只接受用户明确选择的包型目录，不向父目录或其它环境搜索。
  if(!present(manifestFile))fail('SETUP_BUNDLE_MANIFEST_MISSING');
  const manifestBytes=plainFile(manifestFile,1024*1024);
  const manifest=JSON.parse(manifestBytes.toString('utf8'));
  if(![2,3].includes(manifest.schemaVersion)||manifest.version!==metadata.cliVersion||manifest.buildTarget!==undefined&&!['release','debug','development'].includes(manifest.buildTarget)||!Array.isArray(manifest.packages))fail('SETUP_BUNDLE_INVALID');
  const files=[metadata.cliPackage,'@jiguang_organization/product-jpush'].map((name,index)=>{
    const matches=manifest.packages.filter(item=>item.name===name);
    if(matches.length!==1)fail('SETUP_BUNDLE_INVALID');
    const item=matches[0],version=index===0?metadata.cliVersion:metadata.productVersion;
    const expected=name.replace(/^@/u,'').replaceAll('/','-')+'-'+version+'.tgz';
    if(item.version!==version||item.filename!==expected||!Number.isSafeInteger(item.size)||item.size<1||item.size>maximumPackage||!/^[a-f0-9]{64}$/u.test(item.sha256))fail('SETUP_BUNDLE_INVALID');
    const filename=path.join(root,'packages',expected),bytes=plainFile(filename,maximumPackage);
    if(bytes.length!==item.size||hash(bytes)!==item.sha256)fail('SETUP_BUNDLE_DIGEST_INVALID');
    return {name,version,filename:expected,sha256:item.sha256,bytes};
  });
  return {root,manifestDigest:hash(manifestBytes),files,buildTarget:manifest.buildTarget??"release"};
}

function npmIdentity(filename){
  const entry=plainFile(filename),manifest=plainFile(path.join(path.dirname(filename),'..','package.json'));
  const parsed=JSON.parse(manifest.toString('utf8'));
  if(parsed.name!=='npm'||!semver.test(parsed.version))fail('NPM_UNAVAILABLE');
  return {version:parsed.version,digest:hash(json({entry:hash(entry),manifest:hash(manifest)}))};
}

/** 只复用已知无业务写入的调用。诊断本身始终报告当前健康状态。 */
function reuseHealth(args) {
  if (args[0] === 'schema' || args[0] === '--version') return true;
  if (args[0] !== 'jpush') return false;
  return ['apps list','apps get','stats get','docs read','docs search','knowledge status','knowledge search'].includes(args.slice(1,3).join(' '));
}

function skipUpdateReminder(args) {
  if (args.includes('--confirm') || args.includes('--offline')) return true;
  const [command,action,leaf]=args;
  if (command==='auth' && action==='login' && ['complete','status'].includes(leaf)) return true;
  if (command==='skills' && action==='trace') return true;
  if (command!=='jpush') return false;
  if (['push','doctor','project','integration'].includes(action) || (action==='knowledge' && leaf==='status')) return true;
  return action==='knowledge' && leaf==='search'
    && args.some((word,index)=>word==='--mode=local'||word==='--mode'&&args[index+1]==='local');
}

function capture(entry,args,environment,cwd,timeout=120000) {
  const child=spawnSync(process.execPath,[entry,...args],{encoding:'utf8',env:environment,cwd,shell:false,timeout,maxBuffer:2*1024*1024,stdio:['ignore','pipe','pipe']});
  return {status:child.status,stdout:child.stdout??'',errorCode:child.error?.code,signal:child.signal};
}

function managedIdentity(managedRoot,metadata,location) {
  function ownedVersion(version) {
    if(typeof version!=='string'||!semver.test(version))return false;
    const directory=path.join(managedRoot,version);
    try {
      if(!physicalDirectory(directory))return false;
      const receipt=JSON.parse(plainFile(path.join(directory,'.jiguang-package.json'),1024*1024));
      return receipt.schemaVersion===1&&receipt.manifest?.id==='jiguang-skill'&&receipt.manifest?.kind==='skill'&&
        receipt.manifest?.version===version&&receipt.sourceDigest===hash('npm:'+metadata.cliPackage+'@'+version);
    }catch{return false;}
  }
  function managedPointer() {
    try {
      if(realpathSync(location)!==path.join(managedRoot,metadata.cliVersion)||!ownedVersion(metadata.cliVersion))return;
      const pointer=JSON.parse(plainFile(path.join(managedRoot,'current.json'),1024));
      if(pointer.schemaVersion===1 && [pointer.current,pointer.previous].includes(metadata.cliVersion) &&
          typeof pointer.current==='string' && semver.test(pointer.current))return pointer;
    }catch{/* A standalone copy has its own local result and never imports managed history. */}
  }
  return {ownedVersion,pointer:managedPointer()};
}

// Node 20 没有 import.meta.main。只认受管 current 或明确指向它的 Agent 别名，以及同一安装已登记的旧版本。
function enteredManagedAlias(entry) {
  const root=path.join(homedir(),'.jiguang-cli','skills','jiguang-skill');
  const directory=path.dirname(path.dirname(entry)),current=path.join(root,'current');
  if(entry!==path.join(directory,'scripts','runtime.mjs'))return false;
  if(directory!==current && path.toNamespacedPath(path.resolve(path.dirname(directory),readlinkSync(directory)))!==path.toNamespacedPath(current))return false;
  const metadata=readMetadata(),location=fileURLToPath(new URL('../',import.meta.url));
  const {ownedVersion,pointer}=managedIdentity(root,metadata,path.resolve(location));
  return Boolean(pointer && pointer.previous===metadata.cliVersion && ownedVersion(pointer.current) &&
    realpathSync(entry)===path.join(root,pointer.current,'scripts','runtime.mjs'));
}

/** 依赖注入只供隔离测试，命令行不能指定执行器或安装目标。 */
export function runtime(options={}) {
  const home=path.resolve(options.home??homedir()),environment=options.environment??process.env;
  const metadata=options.metadata??readMetadata();
  const execute=options.execute??capture,resolveNpm=options.resolveNpm??resolveNpmCli;
  const candidates=options.candidates??(()=>existingDirectories(environment,metadata));
  const root=path.join(home,metadata.runtimeDirectory,'data','skill-runtime');
  const identity=`${metadata.cliVersion}-${process.platform}-${process.arch}`;
  const destination=path.join(root,identity);
  const healthFile=path.join(root,'.runtime-health.json');
  const sourceFile=options.sourceFile??fileURLToPath(new URL('../reference/source-info.json',import.meta.url));
  function userProductConflict(){
    const directory=path.join(home,'.jiguang-cli','data','products','node_modules','@jiguang_organization','product-jpush');
    if(!present(directory))return false;
    try{return !packageAt(directory,'@jiguang_organization/product-jpush',metadata.productVersion);}catch{return true;}
  }
  const profiles=new Map(),buildTargets=new Map();
  const environmentOf=entry=>profiles.get(entry);
  const boundEnvironment=entry=>({...environment,JIGUANG_CLI_ENVIRONMENT:environmentOf(entry)});
  function activeHost(directory,version){
    if (!physicalDirectory(directory)) return;
    const pkg=JSON.parse(plainFile(path.join(directory,"package.json")).toString("utf8"));
    if(pkg.name!==metadata.cliPackage || pkg.exports?.["./runtime-generation"]?.default!=="./dist/distribution/generation.js")return;
    const physical=packageAt(directory,metadata.cliPackage,pkg.version);
    if(!physical)return;
    const base=path.join(home,".jiguang-cli","data","cli-generations",hash(directory));
    if (!present(path.join(base,"active.json")))return;
    verifyReleasePackage(directory);
    const probe=execute(physical.entry,["__active-generation","--json"],{...environment,JIGUANG_NO_UPDATE_CHECK:"1"});
    if(probe.status!==0)return;
    const slot=JSON.parse(probe.stdout);
    if(!slot||slot.version!==version||typeof slot.root!=="string"||path.dirname(slot.root)!==base||
       !/^[a-f0-9-]{36}$/u.test(path.basename(slot.root))||!physicalDirectory(slot.root,false,true))return;
    const location=path.join(slot.root,"node_modules",metadata.cliPackage);
    verifyReleasePackage(location);
    return {directory:location,launcher:physical.entry};
  }
  function selected(warm=false){
    function verify(found,route){
      const {fingerprint,...installed}=found;
      const warnings=doctor(found.entry,warm?fingerprint:undefined,found.prefix);
      return {...installed,route,buildTarget:buildTargets.get(found.entry),environment:environmentOf(found.entry),warnings};
    }
    if(userProductConflict())fail('SETUP_PRODUCT_CONFLICT');
    for(const directory of candidates()){
      try{
        const active=activeHost(directory,metadata.cliVersion);
        const found=installation(active?.directory??directory,metadata,home);
        if(found){
          const globalLauncher=process.platform==='win32'
            ? present(path.resolve(directory,'../../../jiguang-cli.cmd'))
            : path.basename(path.resolve(directory,'../../..'))==='lib';
          const pkg=!active&&globalLauncher?JSON.parse(plainFile(path.join(directory,'package.json'))):undefined;
          const prefix=pkg?.jiguangManagedDispatch===1&&pkg.exports?.['./runtime-generation']?.default==='./dist/distribution/generation.js'?['__pinned-skill',metadata.cliVersion]:undefined;
          return verify({...found,launcher:active?.launcher??found.entry,...(prefix?{prefix}:{})},'existing');
        }
      }catch(error){if(/^SETUP_ENVIRONMENT_/u.test(error.message))throw error; /* 不执行不安全或不兼容的现有命令。 */ }
    }
    if(!present(destination))return undefined;
    if(!physicalDirectory(destination))return undefined;
    const receipt=JSON.parse(plainFile(path.join(destination,'runtime-receipt.json')).toString('utf8'));
    if(receipt.schemaVersion!==1||receipt.cliVersion!==metadata.cliVersion||receipt.productVersion!==metadata.productVersion||receipt.platform!==process.platform||receipt.arch!==process.arch)fail('SETUP_RECEIPT_INVALID');
    const found=installation(path.join(destination,'node_modules',metadata.cliPackage),metadata,home);
    if(!found)fail('SETUP_RUNTIME_INVALID');
    return {...verify(found,'private'),installSource:receipt.source};
  }
  function inspect(bundleDirectory,includeWarnings=false){
    const match=/^v(\d+)\.(\d+)\.(\d+)$/u.exec(process.version);
    if(!match||Number(match[1])<20||Number(match[1])===20&&Number(match[2])<19)fail('SETUP_NODE_UNSUPPORTED');
    physicalDirectory(home);
    if(userProductConflict())return {state:'blocked',code:'SETUP_PRODUCT_CONFLICT',next:'review-existing-product-before-install'};
    const found=selected();
    if(found)return {state:'ready',route:found.route,cliVersion:metadata.cliVersion,productVersion:metadata.productVersion,buildTarget:found.buildTarget,environment:found.environment,login:'not-checked',...(includeWarnings?{warnings:found.warnings}:{})};
    if(present(destination))fail('SETUP_RUNTIME_INVALID');
    const npm=resolveNpm(),npmState=npmIdentity(npm);
    const bundle=bundleDirectory?releaseBundle(bundleDirectory,metadata):undefined;
    if(!bundle&&!metadata.publicInstallEnabled)return {state:'blocked',code:'SETUP_PUBLIC_RUNTIME_UNAVAILABLE',next:'provide-verified-local-release',cliVersion:metadata.cliVersion,productVersion:metadata.productVersion};
    const plan={schemaVersion:1,buildTarget:bundle?.buildTarget??metadata.buildTarget,action:'install-private-runtime',cliVersion:metadata.cliVersion,productVersion:metadata.productVersion,platform:process.platform,arch:process.arch,node:process.version,npmVersion:npmState.version,npmDigest:npmState.digest,source:bundle?'local-release':'public-npm',...(bundle?{bundleDigest:bundle.manifestDigest,packages:bundle.files.map(({name,version,sha256})=>({name,version,sha256}))}:{registry:metadata.registry,packages:[metadata.cliPackage,'@jiguang_organization/product-jpush'].map((name,index)=>({name,version:index===0?metadata.cliVersion:metadata.productVersion}))}),target:'user-private-runtime',targetBinding:hash(json({home,device:lstatSync(home).dev,inode:lstatSync(home).ino})),lifecycleScripts:false,globalChanges:false,login:false};
    return {state:'needs-install',plan,approvalHash:hash(json(plan))};
  }
  function healthKey(fingerprint,profile){
    if(!fingerprint)return undefined;
    try{
      const owner=lstatSync(home);
      return hash(json({fingerprint,profile,home,device:owner.dev,inode:owner.ino,node:process.version,executable:realpathSync(process.execPath),cli:metadata.cliVersion,product:metadata.productVersion}));
    }catch{return undefined;}
  }
  function recentHealth(key){
    if(!key)return false;
    try{
      if(!physicalDirectory(root,false,true))return false;
      const cache=JSON.parse(plainFile(healthFile,512).toString('utf8'));
      const now=Date.now();
      return cache.schemaVersion===1&&cache.key===key&&Number.isSafeInteger(cache.at)&&cache.at<=now&&now-cache.at<60_000;
    }catch{return false;}
  }
  function rememberHealth(key){
    if(!key)return;
    let temporary;
    try{
      physicalDirectory(root,true,true);
      temporary=path.join(root,`.health-${randomUUID()}.tmp`);
      writeFileSync(temporary,json({schemaVersion:1,key,at:Date.now()}),{mode:0o600,flag:'wx'});
      renameSync(temporary,healthFile);
    }catch{ /* 缓存不可写时，下次继续完整检查。 */ }
    finally{if(temporary)try{rmSync(temporary,{force:true});}catch{ /* 保留不可处理文件，不能影响业务。 */ }}
  }
  function doctor(entry,fingerprint,prefix=[]){
    const info=execute(entry,[...prefix,'config','show','--json'],environment);
    let profile;try{profile=JSON.parse(info.stdout).data;}catch{fail('SETUP_ENVIRONMENT_UNVERIFIED');}
    if(info.status!==0||!profile||profile.configurationError||!(profile.environment==='pro'||profile.buildTarget==='debug'&&profile.profileSource==='external'&&profile.profileVerified===true)||!['release','debug','development'].includes(profile.buildTarget))fail('SETUP_ENVIRONMENT_MISMATCH');
    profiles.set(entry,profile.environment);buildTargets.set(entry,profile.buildTarget);
    const key=healthKey(fingerprint,profile);
    if(recentHealth(key))return [];
    const result=execute(entry,[...prefix,'doctor','--json'],boundEnvironment(entry));
    let payload;try{payload=JSON.parse(result.stdout);}catch{fail('SETUP_VERIFY_FAILED');}
    const checks=payload.data?.checks;
    if(![0,2,3].includes(result.status)||!Array.isArray(checks)||!checks.some(check=>check.id==='product:jpush'&&check.state==='passed')||checks.some(check=>['node','product:jpush'].includes(check.id)&&check.state==='failed'))fail('SETUP_VERIFY_FAILED');
    rememberHealth(key);
    return checks.filter(check=>!check.id.startsWith('skill:')&&!check.id.startsWith('agent:')&&check.state!=='passed').map(({id,state,code})=>({id,state,code}));
  }
  function install(approvalHash,bundleDirectory){
    const report=inspect(bundleDirectory,true);
    if(report.state==='ready')return {...report,changed:false};
    if(report.state!=='needs-install')return report;
    if(typeof approvalHash!=='string'||approvalHash!==report.approvalHash)fail('SETUP_APPROVAL_REQUIRED');
    const bundle=bundleDirectory?releaseBundle(bundleDirectory,metadata):undefined;
    // 只有确认后的安装进入写路径；不触碰全局命令、Agent 目录或凭据配置。
    physicalDirectory(home);
    if(bundle&&bundle.manifestDigest!==report.plan.bundleDigest)fail('SETUP_PLAN_CHANGED');
    physicalDirectory(root,true,true);
    const lock=path.join(root,'.install.lock');let fd;
    try{fd=openSync(lock,'wx',0o600);}catch{fail('SETUP_BUSY');}
    const rootIdentity=lstatSync(root),lockIdentity=fstatSync(fd);
    const rootUnchanged=()=>{try{const current=lstatSync(root);return !current.isSymbolicLink()&&realpathSync(root)===root&&current.dev===rootIdentity.dev&&current.ino===rootIdentity.ino;}catch{return false;}};
    const staging=path.join(root,`.staging-${randomUUID()}`);let stagingIdentity;
    const ownStaging=()=>{try{const current=lstatSync(staging);return stagingIdentity&&!current.isSymbolicLink()&&current.isDirectory()&&current.dev===stagingIdentity.dev&&current.ino===stagingIdentity.ino;}catch{return false;}};
    try{
      writeFileSync(fd,json({pid:process.pid,createdAt:new Date().toISOString()}));
      if(present(destination))fail('SETUP_RUNTIME_EXISTS');
      mkdirSync(staging,{mode:0o700});stagingIdentity=lstatSync(staging);
      const requested=[];
      if(bundle){
        const packages=path.join(staging,'.packages');mkdirSync(packages,{mode:0o700});
        for(const file of bundle.files){const filename=path.join(packages,file.filename);writeFileSync(filename,file.bytes,{mode:0o600,flag:'wx'});requested.push(filename);}
      }else for(const item of report.plan.packages)requested.push(item.name+'@'+item.version);
      const npm=resolveNpm();
      if(npmIdentity(npm).digest!==report.plan.npmDigest)fail('SETUP_PLAN_CHANGED');
      const result=execute(npm,['install','--json','--prefix',staging,'--ignore-scripts','--no-audit','--no-fund','--save-exact','--registry='+metadata.registry,'--@jiguang_organization:registry='+metadata.registry,...requested],{...environment,npm_config_global:'false',npm_config_location:'project'},staging);
      if(!rootUnchanged()||!ownStaging())fail('SETUP_PATH_CHANGED');
      if(result.status!==0){
        // 仅解析有界 JSON 错误码；不回显 npm 的正文、路径、凭据或日志。
        let code;try{code=JSON.parse(result.stdout).error?.code;}catch{ /* 保留通用安装失败。 */ }
        if(!bundle&&(result.errorCode==="ETIMEDOUT"||temporaryNpmDownload(result.stdout)))fail('SETUP_DOWNLOAD_UNAVAILABLE');
        fail(!bundle&&['E404','ETARGET'].includes(code)?'SETUP_PUBLIC_PACKAGE_NOT_FOUND':'SETUP_INSTALL_FAILED');
      }
      const found=installation(path.join(staging,'node_modules',metadata.cliPackage),metadata,home);
      if(!found)fail('SETUP_VERIFY_FAILED');
      const warnings=doctor(found.entry);
      if(buildTargets.get(found.entry)!==report.plan.buildTarget)fail('SETUP_ENVIRONMENT_MISMATCH');
      writeFileSync(path.join(staging,'runtime-receipt.json'),json({schemaVersion:1,cliVersion:metadata.cliVersion,productVersion:metadata.productVersion,platform:process.platform,arch:process.arch,source:report.plan.source,approvalHash}),{mode:0o600,flag:'wx'});
      // npm 不运行生命周期脚本；仅保留运行时，不在此处创建 Skill 缓存和入口。
      rmSync(path.join(staging,'.packages'),{recursive:true,force:true});
      if(!rootUnchanged()||!ownStaging()||present(destination))fail('SETUP_PATH_CHANGED');
      renameSync(staging,destination);
      return {state:'ready',route:'private',cliVersion:metadata.cliVersion,productVersion:metadata.productVersion,changed:true,buildTarget:buildTargets.get(found.entry),environment:environmentOf(found.entry),login:'not-checked',warnings};
    }finally{
      if(rootUnchanged()){
        if(ownStaging())rmSync(staging,{recursive:true,force:true});
        try{const current=lstatSync(lock);if(current.dev===lockIdentity.dev&&current.ino===lockIdentity.ino&&!current.isSymbolicLink())rmSync(lock);}catch{ /* 保留未知替换。 */ }
      }
      closeSync(fd);
    }
  }
  function coordinate(entry,agentOverride){
    const filename=sourceFile;
    if(!present(filename))return {state:'not-required'};
    try{
      const descriptor=JSON.parse(plainFile(filename).toString('utf8'));
      const agent=agentOverride??options.agent??(environment.CODEX_THREAD_ID?'codex':environment.CLAUDECODE==='1'?'claude':descriptor.agent);
      if(typeof agent!=='string'||!agent)return {state:'manual-required',code:'SKILL_SOURCE_AGENT_UNKNOWN'};
      if(!['standalone','marketplace'].includes(descriptor.distribution)||descriptor.skill!=='jiguang-skill')return {state:'manual-required',code:'SKILL_SOURCE_INVALID'};
      const capability=execute(entry,['schema','skills sources register','--json'],boundEnvironment(entry));
      const schema=JSON.parse(capability.stdout);
      if(capability.status!==0||schema.data?.path!=='skills sources register')return {state:'manual-required',code:'SKILL_SOURCE_HOST_UNSUPPORTED'};
      const result=execute(entry,['skills','sources','register','jiguang-skill','--agent',agent,'--path',realpathSync(path.dirname(path.dirname(filename))),'--json'],boundEnvironment(entry));
      const report=JSON.parse(result.stdout);return report.data??{state:'manual-required',code:'SKILL_SOURCE_FAILED'};
    }catch{return {state:'manual-required',code:'SKILL_SOURCE_FAILED'};}
  }
  const skillRoot=options.skillDirectory??fileURLToPath(new URL('../',import.meta.url));
  const managedRoot=path.join(home,'.jiguang-cli','skills','jiguang-skill');
  const location=path.resolve(skillRoot);
  const {ownedVersion,pointer}=managedIdentity(managedRoot,metadata,location);
  const fallbackHistory=revision=>{
    const history=[];
    for(const version of [pointer.current,pointer.previous]){
      if(!ownedVersion(version))continue;
      const last=autoUpdateControl(home,path.join(managedRoot,version)).status().lastRun;
      if(last?.revision!==revision || last.current!==version || !Number.isFinite(last.at))continue;
      if(version!==pointer.current && (last.state!=='updated'||(last.target??last.targetVersion)!==pointer.current))continue;
      history.push(last);
    }
    return history.sort((a,b)=>b.at-a.at)[0];
  };
  const control=pointer?autoUpdateControl(home,managedRoot,fallbackHistory):autoUpdateControl(home,location);
  function retainedHost(){
    if(!pointer)return;
    for(const directory of candidates()){
      try {
        const pkg=JSON.parse(plainFile(path.join(directory,"package.json")));
        if(pkg.name!==metadata.cliPackage||pkg.jiguangManagedDispatch!==1||pkg.exports?.["./runtime-generation"]?.default!=="./dist/distribution/generation.js")continue;
        const launcher=packageAt(directory,metadata.cliPackage,pkg.version);
        if(!launcher)continue;
        verifyReleasePackage(directory);
        const probe=execute(launcher.entry,['__managed-generation',metadata.cliVersion,'--json'],{...environment,JIGUANG_NO_UPDATE_CHECK:'1'});
        if(probe.status!==0)continue;
        const target=JSON.parse(probe.stdout);
        if(!target||![metadata.cliVersion,pointer.previous].includes(target.version)||!ownedVersion(target.version))continue;
        if(pointer.current!==metadata.cliVersion && target.version!==metadata.cliVersion)continue;
        const base=path.join(home,'.jiguang-cli','data','cli-generations',hash(directory));
        if(target.directory!==directory){
          const slot=path.dirname(path.dirname(path.dirname(target.directory)));
          if(path.dirname(slot)!==base||!/^[0-9a-f-]{36}$/u.test(path.basename(slot))||
             target.directory!==path.join(slot,'node_modules',metadata.cliPackage)||!physicalDirectory(slot,false,true))continue;
        }
        const found=installation(target.directory,{...metadata,cliVersion:target.version,productVersion:target.version},home);
        if(!found)continue;
        verifyReleasePackage(found.directory);verifyReleasePackage(found.productDirectory);
        const prefix=target.directory===directory?['__pinned-skill',target.version]:[];
        doctor(found.entry,undefined,prefix);
        return {...found,prefix};
      }catch{/* Only a sealed published CLI with the verified active or previous Skill receipt can be selected. */}
    }
  }
  // 业务结束和后台任务开始时都重读已验证的受管指针。
  const currentWrapper=(expected=metadata.cliVersion)=>!pointer || managedIdentity(managedRoot,metadata,location).pointer?.current===expected;
  const updater=createSkillUpgrade({home,metadata,skillRoot,currentWrapper,activity:control,updateControl:control,activeHost,selected,execute,environment,plainFile,physicalDirectory,now:options.now,checkpoint:options.upgradeCheckpoint,prepare:target=>{
    const next=runtime({...options,home,environment,metadata:{...metadata,cliVersion:target,productVersion:target},candidates:()=>[]});
    const plan=next.check();
    if(plan.state==='needs-install')next.install(plan.approvalHash);
    else if(plan.state!=='ready')fail('SETUP_UPGRADE_PREPARATION_FAILED');
    const found=next.locate();if(!found)fail('SETUP_UPGRADE_VERIFY_FAILED');return found;
  }});
  async function run(args,agent){
    if(!Array.isArray(args)||args.length===0||args.some(arg=>typeof arg!=='string'||arg.includes('\0')))fail('SETUP_ARGUMENT_INVALID');
    const inspection=['config','doctor','cache','storage','schema','auto-update','upgrade','--version','--help','-h'].includes(args[0])||args.includes('--help')||args.includes('-h')||args[0]==='auth'&&args[1]==='login'&&args[2]==='status'||args[0]==='skills'&&args[1]==='sources';
    const leave=await control.enterBusiness({immutable:Boolean(pointer)});
    let code;
    try {
      const warm=reuseHealth(args)&&(inspection||!present(sourceFile));
      const found=pointer?.previous===metadata.cliVersion ? retainedHost()??selected(warm) : selected(warm)??retainedHost();
      if(!found)fail('SETUP_NOT_READY');

      const source=inspection?{state:'not-required'}:coordinate(found.entry,agent);
      if(source.state==='manual-required')process.stderr.write('jiguang-skill: '+(/^SKILL_SOURCE_[A-Z_]+$/u.test(source.code)?source.code:'SKILL_SOURCE_FAILED')+'\n');
      if(source.restartRequired)process.stderr.write('jiguang-skill: SKILL_SOURCE_RELOAD_REQUIRED\n');
      code=await new Promise(resolve=>{
        const child=spawn(process.execPath,[found.entry,...(found.prefix??[]),...args],{env:{...boundEnvironment(found.entry),JIGUANG_NO_UPDATE_CHECK:'1'},stdio:'inherit',shell:false});
        const interrupt=()=>child.kill('SIGINT'),terminate=()=>child.kill('SIGTERM');
        process.on('SIGINT',interrupt);process.on('SIGTERM',terminate);
        const finish=code=>{process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',terminate);resolve(code);};
        child.once('error',()=>finish(1));
        child.once('exit',(code,signal)=>{
          finish(typeof code==='number'?code:signal==='SIGINT'?130:signal==='SIGTERM'?143:1);
        });
      });
    } finally { try{leave();}catch{/* Preserve the business exit code. */} }
    if(code===0 && args[0]==='jpush' && !inspection && !skipUpdateReminder(args) && currentWrapper()) {
      try {(options.scheduleUpdate??control.schedule)(fileURLToPath(import.meta.url),['__background-update'],{...environment,HOME:home,USERPROFILE:home});}
      catch { /* Failure to enqueue preserves the business result. */ }
    }
    return code;
  }

  return {check:inspect,install,run,autoUpdate:updater.autoUpdate,upgradeCheck:updater.check,upgrade:updater.upgrade,deferUpgrade:updater.defer,locate:selected};
}

export function main(argv,service=runtime()){
  const action=argv[0];
  if(action==='run'){
    if(argv[1]==='--')return service.run(argv.slice(2));
    if(argv[1]==='--agent'&&argv[2]&&argv[3]==='--')return service.run(argv.slice(4),argv[2]);
    fail('SETUP_ARGUMENT_INVALID');
  }
  if(action==="__background-update"){
    if(argv.length!==2 || typeof argv[1]!=="string" || !/^(?:default|[a-f0-9-]{36})$/u.test(argv[1])) fail("SETUP_ARGUMENT_INVALID");
    service.autoUpdate("run",true,undefined,{background:true,revision:argv[1]});
    return 0;
  }
  if(action==='auto-update'){
    if(argv.length!==2||!['enable','disable','run','status'].includes(argv[1]))fail('SETUP_ARGUMENT_INVALID');
    let retry;
    if(argv[1]==="run" && process.env.JIGUANG_SKILL_RETRY_CHECK){
      try { retry=JSON.parse(process.env.JIGUANG_SKILL_RETRY_CHECK); } catch { fail("SETUP_ARGUMENT_INVALID"); }
      if(!record(retry)||typeof retry.revision!=="string"||typeof retry.checkedAt!=="string")fail("SETUP_ARGUMENT_INVALID");
    }
    const result=retry ? service.autoUpdate("run",true,undefined,retry) : service.autoUpdate(argv[1]);
    process.stdout.write(json({schemaVersion:1,command:'skill-auto-update',...result}));
    return ['paused','busy','check-unavailable','blocked','retry-later'].includes(result.state)?2:0;
  }
  if(action==='upgrade'){
    let report;
    if(argv.length===2&&argv[1]==='--check')report=service.upgradeCheck();
    else if(argv.length===3&&argv[1]==='--approve')report=service.upgrade(argv[2]);
    else if(argv.length===3&&argv[1]==='--skip')report=service.deferUpgrade(argv[2]);
    else if(argv.length===2&&argv[1]==='--later')report=service.deferUpgrade();
    else fail('SETUP_ARGUMENT_INVALID');
    process.stdout.write(json({schemaVersion:1,command:'skill-runtime-upgrade',...report}));
    return ['updated','up-to-date','skipped','deferred'].includes(report.state)?0:['needs-update','needs-install','needs-channel-update'].includes(report.state)?3:2;
  }
  if(!['check','install'].includes(action))fail('SETUP_ARGUMENT_INVALID');
  let bundle,approval;
  for(let index=1;index<argv.length;index+=2){
    const key=argv[index],value=argv[index+1];
    if(!value)fail('SETUP_ARGUMENT_INVALID');
    if(key==='--bundle'&&bundle===undefined)bundle=path.resolve(value);
    else if(key==='--approve'&&approval===undefined&&action==='install')approval=value;
    else fail('SETUP_ARGUMENT_INVALID');
  }
  const report=action==='check'?service.check(bundle):service.install(approval,bundle);
  process.stdout.write(json({schemaVersion:1,command:'skill-runtime-'+action,...report}));
  return report.state==='ready'?0:report.state==='needs-install'?3:2;
}
let direct=import.meta.main;
if(direct===undefined && process.argv[1]){
  const entry=path.resolve(process.argv[1]);
  try{direct=pathToFileURL(realpathSync(entry)).href===import.meta.url||enteredManagedAlias(entry);}catch{/* 不能验证的别名视为导入。 */}
}
if(direct){
  try{process.exitCode=await main(process.argv.slice(2));}
  catch(error){const code=/^(?:SETUP_[A-Z_]+|NPM_UNAVAILABLE)$/u.test(error.message)?error.message:'SETUP_FAILED';process.stdout.write(json({schemaVersion:1,state:'failed',code,...(code==='SETUP_PUBLIC_PACKAGE_NOT_FOUND'?{message:'公共 npm 包或指定版本不存在，可能尚未发布。请核对版本或提供已验证的本地交付包；不会自动重试、降级或切换来源。'}:{})}));process.exitCode=2;}
}
