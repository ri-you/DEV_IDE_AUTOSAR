# Local Code Studio
#
# Copyright (c) 2026 RI-YOU
# SPDX-License-Identifier: MIT

"""AT-SPI desktop controls; generic input is explicitly restricted to X11."""
import json, sys, os, subprocess, time

def run(r):
    try:
        import pyatspi
    except ImportError:
        raise RuntimeError('Linux 需要 python3-pyatspi 和桌面辅助功能服务 AT-SPI；请在软件包管理器安装并启用辅助功能后重试')
    desktop = pyatspi.Registry.getDesktop(0)
    apps = [a for a in desktop if a]
    def pid(a):
        return a.get_process_id()
    action = r['action']
    if action == 'list':
        return [{'pid': pid(a), 'name': a.name} for a in apps][:100]
    app = next((a for a in apps if pid(a) == r['pid']), None)
    if app is None:
        raise RuntimeError('未找到该进程的 AT-SPI 窗口')
    windows = [c for c in app if c]
    def children(n):
        return [c for c in n if c][:120]
    def node(n, ident):
        out = {'id':ident, 'name': n.name or '', 'role': n.getRoleName()}
        try:
            e=n.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            out['bounds']={'x':e.x,'y':e.y,'width':e.width,'height':e.height}
        except Exception: pass
        try:
            out['canSetValue']=bool(n.queryEditableText())
            out['value']=n.queryText().getText(0,-1)[:300]
        except Exception: pass
        return out
    count=0
    def inspect(n, ident, depth=0):
        nonlocal count
        count+=1
        out=node(n,ident)
        if depth<5 and count<120:
            out['children']=[inspect(c,ident+'/'+str(i),depth+1) for i,c in enumerate(children(n)[:40]) if count<120]
        return out
    if action=='inspect': return [inspect(w,'w'+str(i)) for i,w in enumerate(windows[:15])]
    if action=='find':
        found=[];query=r['query'].lower();query='text' if query in ['axtextarea','controltype.edit'] else query
        def search(n,ident,depth=0):
            nonlocal count
            if count>=1200 or depth>8 or len(found)>=20:return
            count+=1;item=node(n,ident)
            if query in (item['role']+' '+item['name']+' '+item.get('value','')).lower():found.append(item)
            for i,c in enumerate(children(n)):search(c,ident+'/'+str(i),depth+1)
        for i,w in enumerate(windows[:15]):search(w,'w'+str(i))
        return {'matches':found,'scanned':count,'truncated':count>=1200}
    def xdo(*args):
        if os.environ.get('XDG_SESSION_TYPE')=='wayland' or os.environ.get('WAYLAND_DISPLAY'):
            raise RuntimeError('Wayland 不允许 X11 通用输入；请使用可访问控件，或切换到 X11 会话。文件与命令工具不受此限制')
        try:return subprocess.check_output(['xdotool',*map(str,args)],text=True,timeout=8).strip()
        except FileNotFoundError:raise RuntimeError('X11 输入需要 xdotool，请通过软件包管理器安装后重试')
    if action in ['activate','shortcut','click','drag']:
        wins=xdo('search','--onlyvisible','--pid',r['pid']).splitlines()
        if not wins:raise RuntimeError('未找到目标 X11 窗口')
        xdo('windowactivate','--sync',wins[-1]);time.sleep(.15)
        if xdo('getactivewindow')!=wins[-1]:raise RuntimeError('无法确认目标窗口在前台')
        if action=='shortcut':
            parts=r['key'].split('+');mapping={'CMD':'ctrl','CTRL':'ctrl','ALT':'alt','SHIFT':'shift','SUPER':'super','Space':'space','Backspace':'BackSpace','Escape':'Escape'}
            xdo('key','--clearmodifiers','+'.join(mapping.get(k,k) for k in parts))
        if action in ['click','drag']:
            xdo('mousemove','--sync',round(r['x']),round(r['y']));xdo('mousedown',1)
            try:
                if action=='drag':
                    for i in range(1,17):xdo('mousemove',round(r['x']+(r['toX']-r['x'])*i/16),round(r['y']+(r['toY']-r['y'])*i/16))
            finally:xdo('mouseup',1)
        return {'action':action,'eventsDispatched':True,'note':'请重新读取界面确认结果'}
    parts=r['elementId'].split('/');n=windows[int(parts[0][1:])]
    for part in parts[1:]:n=children(n)[int(part)]
    if action=='press':
        a=n.queryAction()
        if a.nActions<1 or not a.doAction(0):raise RuntimeError('控件未公开可执行动作')
    elif action=='setValue':
        if not n.queryEditableText().setTextContents(r['text']):raise RuntimeError('控件拒绝写入文字')
    elif action=='key':
        current=n.queryText().getText(0,-1)
        if current!=r.get('expectedText') or not current:raise RuntimeError('输入框内容已变化，未发送回车')
        n.queryComponent().grabFocus();pyatspi.Registry.generateKeyboardEvent(0xff0d,None,pyatspi.KEY_SYM);time.sleep(.4)
        return {'action':action,'inputCleared':not n.queryText().getText(0,-1)}
    else:raise RuntimeError('不支持的操作')
    return {'action':action,'elementId':r['elementId']}
try:
    print(json.dumps({'ok':True,'result':run(json.load(sys.stdin))},ensure_ascii=False))
except Exception as error:
    print(json.dumps({'ok':False,'error':str(error)},ensure_ascii=False));sys.exit(1)
