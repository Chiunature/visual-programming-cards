'use strict';
// Execute the shipping connect/write/close members with deterministic Android doubles.
// No Android package build, BLE radio, device, or firmware is involved.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const root=path.resolve(process.env.CARD_APP_ROOT||path.join(__dirname,'..'));
const source=path.resolve(process.env.CARD_NATIVE_PLUGIN||path.join(root,'android/app/src/main/java/com/cardprogramming/app/SparkBlePlugin.java'));
const plugin=fs.readFileSync(source,'utf8');
const {java:base}=require(path.join(root,'tests/android-gatt-recovery.spec.cjs'));
function member(text,first){const a=text.indexOf(first);assert(a>=0,first);const start=text.indexOf('{',a);let depth=0,quote=null,escape=false,line=false,comment=false;for(let i=start;i<text.length;i++){const c=text[i],n=text[i+1];if(line){if(c==='\n')line=false;continue;}if(comment){if(c==='*'&&n==='/'){comment=false;i++;}continue;}if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c===quote)quote=null;continue;}if(c==='/'&&n==='/'){line=true;i++;continue;}if(c==='/'&&n==='*'){comment=true;i++;continue;}if(c==='"'||c==="'"){quote=c;continue;}if(c==='{')depth++;else if(c==='}'&&!--depth)return text.slice(a,i+1);}throw Error(first);}
let java=base.replace(/NativeGattRecoveryTest/g,'KeleqiNativeProfileTest');
java=java.replace(member(java,'  public static void main(String[] args)'),String.raw`  public static void main(String[] args){
    KeleqiNativeProfileTest connect=new KeleqiNativeProfileTest();PluginCall c=new PluginCall("klq");c.profile="keleqi";
    ConnectRequest checked=connect.validateConnectRequest(c);check(checked!=null&&checked.profile.equals("keleqi"),"KLQ2 profile accepted from actual scan");
    check(checked.service.equals(SERVICE)&&checked.notify.equals(CHARACTERISTIC)&&checked.write.equals(WRITE_CHARACTERISTIC),"standard FFF0/FFF1/FFF2 selected");
    PluginCall absent=new PluginCall("absent");absent.profile="keleqi";absent.deviceId="00:00:00:00:00:01";check(connect.validateConnectRequest(absent)==null&&absent.rejects==1,"unscanned address not accepted");
    PluginCall unknown=new PluginCall("unknown");unknown.profile="unknown";check(connect.validateConnectRequest(unknown)==null&&unknown.rejects==1,"unknown profile still blocked");
    PluginCall probe=new PluginCall("probe");probe.profile="keleqi";probe.values.put("probeOnly","true");check(connect.validateConnectRequest(probe)==null&&"PROBE_READ_ONLY".equals(probe.code),"Xiaobai probe flag cannot enter KLQ2");
    for(int length:new int[]{1,16,20}){KeleqiNativeProfileTest x=ready("keleqi");byte[] bytes=new byte[length];for(int i=0;i<length;i++)bytes[i]=(byte)i;
      PluginCall call=writeCall(bytes);x.write(call);x.main.advance(0);check(x.gatt.writes==1&&call.resolves==0,"opaque chunk accepted but no timer-based completion");
      check(Arrays.equals(x.gatt.lastBytes,bytes)&&!x.remoteUsed,"exact chunk without C2/C4 rewrite or remote ownership");
      PluginCall overlap=writeCall(bytes);x.write(overlap);x.main.advance(0);check(overlap.rejects==1&&x.gatt.writes==1,"one local GATT operation only");
      x.finishOperation(BluetoothGatt.GATT_SUCCESS);check(call.resolves==1&&call.rejects==0,"only local completion resolves chunk");
    }
    for(int length:new int[]{0,21,64}){KeleqiNativeProfileTest x=ready("keleqi");PluginCall call=writeCall(new byte[length]);x.write(call);x.main.advance(0);check(call.rejects==1&&x.gatt.writes==0,"KLQ2 conservative chunk bound");}
    KeleqiNativeProfileTest tiny=ready("keleqi");tiny.negotiatedMtu=19;PluginCall oversize=writeCall(new byte[20]);tiny.write(oversize);tiny.main.advance(0);check(oversize.rejects==1&&tiny.gatt.writes==0,"actual MTU is also enforced");
    KeleqiNativeProfileTest spoof=ready("keleqi");PluginCall coincidence=writeCall(RemoteFrame.released());spoof.write(coincidence);spoof.main.advance(0);check(spoof.gatt.writes==1&&!spoof.remoteUsed,"opaque bytes resembling C1 never acquire remote ownership");
    KeleqiNativeProfileTest unsafe=ready("keleqi");unsafe.remoteUsed=true;BluetoothGatt old=unsafe.gatt;unsafe.disconnectRequested(new PluginCall("old-epoch"));check(old.writes==0&&unsafe.gatt==null,"KLQ2 teardown never emits Xiaobai release even with stale remote flag");
    KeleqiNativeProfileTest timeout=ready("keleqi");PluginCall waiting=writeCall(new byte[20]);BluetoothGatt timed=timeout.gatt;timeout.write(waiting);timeout.main.advance(5000);check(waiting.rejects==1&&timeout.gatt==null&&timed.writes==1,"write timeout retires channel without retransmission");
    KeleqiNativeProfileTest oldEpoch=ready("keleqi");PluginCall stale=new PluginCall("stale");stale.values.put("data",java.util.Base64.getEncoder().encodeToString(new byte[20]));oldEpoch.write(stale);oldEpoch.main.advance(0);check(stale.rejects==1&&oldEpoch.gatt.writes==0,"stale connection cannot write");
    KeleqiNativeProfileTest background=ready("keleqi");BluetoothGatt bg=background.gatt;background.handleOnStop();background.main.advance(0);check(bg.writes==0&&background.gatt==null,"background disconnect has no injected control bytes");
    KeleqiNativeProfileTest normal=ready("xiaobai");PluginCall bad=writeCall(new byte[20]);normal.write(bad);normal.main.advance(0);check(bad.rejects==1&&normal.gatt.writes==0,"KLQ2 generic traffic does not bypass Xiaobai validator");
    PluginCall real=writeCall(c2());normal.write(real);normal.main.advance(0);check(real.rejects==0&&normal.gatt.writes==1,"ordinary valid Xiaobai C2 remains usable");normal.finishOperation(0);
    KeleqiNativeProfileTest spark=ready("spark-ai");PluginCall foreign=writeCall(new byte[20]);spark.write(foreign);spark.main.advance(0);check(foreign.rejects==1&&spark.gatt.writes==0,"KLQ2 traffic does not bypass Spark validator");
    System.out.println("PASS actual native KLQ2 scan/profile/chunk/epoch/completion/teardown guards and unchanged Xiaobai/Spark validation");
  }
  static KeleqiNativeProfileTest ready(String profile){KeleqiNativeProfileTest x=new KeleqiNativeProfileTest();x.profile=profile;x.negotiatedMtu=23;return x;}
  static PluginCall writeCall(byte[] bytes){PluginCall call=new PluginCall("old-epoch");call.values.put("data",java.util.Base64.getEncoder().encodeToString(bytes));return call;}
  static byte[] c2(){byte[] b=new byte[17];b[0]=0x5a;b[1]=(byte)0x97;b[2]=(byte)0x98;b[3]=10;b[4]=(byte)0xc2;b[5]=1;b[6]=4;for(int i=0;i<15;i++)b[15]+=b[i];b[16]=(byte)0xa5;return b;}`);
java=java.replace('boolean getBoolean(String key,boolean fallback){return fallback;}','boolean getBoolean(String key,boolean fallback){return values.containsKey(key)?Boolean.parseBoolean(values.get(key)):fallback;}');
java=java.replace('static final class UploadGate {int resets;void reset(){resets++;}}','static final class UploadGate {int resets;boolean active(){return false;}boolean accept(byte[] bytes){return false;}void reset(){resets++;}}');
java=java.replace(/  static final class Tc01Frame \{[^\n]+\}\n/,'').replace(/  static final class RemoteFrame \{[^\n]+\}\n/,'');
java=java.replace('int disconnects,closes,writes;','int disconnects,closes,writes;byte[] lastBytes;').replace('int kind){writes++;return 0;}','int kind){writes++;lastBytes=bytes.clone();return 0;}');
const fields=['SERVICE','CHARACTERISTIC','WRITE_CHARACTERISTIC'].map(name=>plugin.match(new RegExp('    private static final UUID '+name+'=[^;]+;'))[0].replace('private ',''));
java=java.replace('  static final UUID SERVICE=UUID.randomUUID(),CHARACTERISTIC=UUID.randomUUID(),WRITE_CHARACTERISTIC=UUID.randomUUID();',fields.join('\n'));
const extras=String.raw`
  static final class Base64 {static final int NO_WRAP=0;static byte[] decode(String s,int flags){return java.util.Base64.getDecoder().decode(s);}}
  void beginProgramWrite(PluginCall call,byte[] bytes){throw new AssertionError("KLQ2 cannot dispatch Xiaobai C4 transfer");}
`+['    private boolean matches(','    private void finishOperation(','    @PluginMethod public void write('].map(first=>member(plugin,first).replace('@PluginMethod ','')).join('\n');
java=java.slice(0,java.lastIndexOf('}'))+extras+'\n}\n';
assert(plugin.includes('if(profile.equals("keleqi"))fallbackCharacteristic=null;'),'KLQ2 fallback remains disabled');
const javaExecutable=name=>process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin',name+(process.platform==='win32'?'.exe':'')):name;
const tempRoot=path.resolve(process.env.CARD_NATIVE_TMP||os.tmpdir()),temp=fs.mkdtempSync(path.join(tempRoot,'keleqi-native-'));
const pkg='android/app/src/main/java/com/cardprogramming/app/';
try{
  const file=path.join(temp,'KeleqiNativeProfileTest.java');fs.writeFileSync(file,java);
  const compile=spawnSync(javaExecutable('javac'),['-encoding','UTF-8','-d',temp,...['OtaLayout.java','OtaProbeGate.java','ProgramFrame.java','MultiProgramFrame.java','RemoteFrame.java','Tc01Frame.java','LbsFrame.java','SparkControlFrame.java'].map(n=>path.join(root,pkg,n)),file],{encoding:'utf8',windowsHide:true});assert.equal(compile.status,0,compile.stdout+compile.stderr);
  const run=spawnSync(javaExecutable('java'),['-cp',temp,'com.cardprogramming.app.KeleqiNativeProfileTest'],{encoding:'utf8',windowsHide:true});assert.equal(run.status,0,run.stdout+run.stderr);process.stdout.write(run.stdout);
  for(const [name,from,to,reason]of [
    ['missing-size-guard','bytes.length<1 || bytes.length>20 || bytes.length>negotiatedMtu-3','false','KLQ2 conservative chunk bound'],
    ['injected-release','profile.equals("keleqi") || probeOnly || ota.active()','probeOnly || ota.active()','KLQ2 teardown never emits Xiaobai release']
  ]){assert(java.includes(from));fs.writeFileSync(file,java.replace(from,to));const compile=spawnSync(javaExecutable('javac'),['-encoding','UTF-8','-cp',temp,'-d',temp,file],{encoding:'utf8',windowsHide:true});assert.equal(compile.status,0,compile.stdout+compile.stderr);const red=spawnSync(javaExecutable('java'),['-cp',temp,'com.cardprogramming.app.KeleqiNativeProfileTest'],{encoding:'utf8',windowsHide:true});assert.notEqual(red.status,0,name+' must fail');assert((red.stdout+red.stderr).includes(reason),red.stdout+red.stderr);console.log('RED confirmed: '+name);}
}finally{const checked=path.resolve(temp);assert.equal(path.dirname(checked),tempRoot);assert(path.basename(checked).startsWith('keleqi-native-'));fs.rmSync(checked,{recursive:true,force:true});}
