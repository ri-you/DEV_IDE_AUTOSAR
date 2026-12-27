# Local Code Studio
#
# Copyright (c) 2026 RI-YOU
# SPDX-License-Identifier: MIT

$ErrorActionPreference = 'Stop'
try {
  [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $action = [string]$request.action
  if ($action -in @('activate','shortcut','click','drag')) {
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class StudioInput { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr extra); [DllImport("user32.dll")] public static extern void keybd_event(byte k,byte s,uint f,UIntPtr extra); }'
    [void][StudioInput]::SetProcessDPIAware()
    $target=Get-Process -Id ([int]$request.pid)
    if ($target.MainWindowHandle -eq 0 -or -not [StudioInput]::SetForegroundWindow($target.MainWindowHandle)) { throw '无法激活目标窗口；请检查目标程序是否以更高权限运行' }
    Start-Sleep -Milliseconds 200
    if ([StudioInput]::GetForegroundWindow() -ne $target.MainWindowHandle) { throw '目标窗口未获得前台焦点' }
    if ($action -eq 'shortcut') {
      $parts=([string]$request.key).Split('+')
      $special=@{Return=13;Escape=27;Tab=9;Space=32;Backspace=8;Delete=46;Left=37;Up=38;Right=39;Down=40;Home=36;End=35}
      $last=$parts[-1]; $code=0
      if ($special.ContainsKey($last)) { $code=$special[$last] } elseif ($last -match '^F([1-9]|1[0-2])$') { $code=111+[int]$last.Substring(1) } elseif ($last -cmatch '^[A-Z0-9]$') { $code=[int][char]$last } else { throw '快捷键无效' }
      $modifiers=@{CTRL=17;CMD=17;ALT=18;SHIFT=16;SUPER=91};$held=@()
      try { foreach ($part in $parts[0..([Math]::Max(0,$parts.Length-2))]) { if ($parts.Length -gt 1 -and $modifiers.ContainsKey($part)) { $vk=$modifiers[$part];[StudioInput]::keybd_event([byte]$vk,0,0,[UIntPtr]::Zero);$held+=,$vk } };[StudioInput]::keybd_event([byte]$code,0,0,[UIntPtr]::Zero);[StudioInput]::keybd_event([byte]$code,0,2,[UIntPtr]::Zero) }
      finally { [Array]::Reverse($held);foreach ($vk in $held) { [StudioInput]::keybd_event([byte]$vk,0,2,[UIntPtr]::Zero) } }
    }
    if ($action -in @('click','drag')) {
      [void][StudioInput]::SetCursorPos([int]$request.x,[int]$request.y);[StudioInput]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
      try { if ($action -eq 'drag') { for ($i=1;$i -le 16;$i++) { [void][StudioInput]::SetCursorPos([int]($request.x+($request.toX-$request.x)*$i/16),[int]($request.y+($request.toY-$request.y)*$i/16));Start-Sleep -Milliseconds 15 } } }
      finally { [StudioInput]::mouse_event(4,0,0,0,[UIntPtr]::Zero) }
    }
    @{ok=$true;result=@{action=$action;eventsDispatched=$true;note='已发送输入事件，请重新读取界面确认结果'}} | ConvertTo-Json -Depth 5 -Compress
    exit 0
  }
  if ($action -eq 'list') {
    $result = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
      @{ pid = $_.Id; name = $_.ProcessName; title = $_.MainWindowTitle }
    })
  } else {
    $targetPid = [int]$request.pid
    if ($targetPid -le 0) { throw '请选择有效的进程 PID' }
    $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $targetPid)
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
    if ($windows.Count -eq 0) { throw '未找到该进程的可访问窗口' }
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    function Get-Children($element, [int]$limit = 40) {
      $items = [System.Collections.Generic.List[System.Windows.Automation.AutomationElement]]::new()
      $child = $walker.GetFirstChild($element)
      while ($null -ne $child -and $items.Count -lt $limit) {
        $items.Add($child)
        $child = $walker.GetNextSibling($child)
      }
      return $items.ToArray()
    }
    function Get-Node($element, [string]$id, [int]$depth) {
      $script:nodeCount++
      $node = @{ id = $id; role = $element.Current.ControlType.ProgrammaticName; name = $element.Current.Name; automationId = $element.Current.AutomationId; enabled = $element.Current.IsEnabled }
      $rect=$element.Current.BoundingRectangle
      $node.bounds=@{x=$rect.X;y=$rect.Y;width=$rect.Width;height=$rect.Height}
      $valuePattern = $null
      if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)) {
        $node.value = ([string]$valuePattern.Current.Value).Substring(0, [Math]::Min(300, ([string]$valuePattern.Current.Value).Length))
      }
      if ($depth -lt 5 -and $script:nodeCount -lt 120) {
        $children = @(Get-Children $element)
        $node.children = @()
        for ($index = 0; $index -lt $children.Count -and $script:nodeCount -lt 120; $index++) {
          $node.children += Get-Node $children[$index] "$id/$index" ($depth + 1)
        }
      }
      return $node
    }
    function Resolve-Element([string]$id) {
      $parts = $id.Split('/')
      if ($parts.Count -eq 0 -or $parts[0] -notmatch '^w\d+$') { throw '控件 ID 无效，请重新读取界面' }
      $windowIndex = [int]$parts[0].Substring(1)
      if ($windowIndex -ge $windows.Count) { throw '窗口已变化，请重新读取界面' }
      $element = $windows.Item($windowIndex)
      for ($partIndex = 1; $partIndex -lt $parts.Count; $partIndex++) {
        $part = $parts[$partIndex]
        if ($part -notmatch '^\d+$') { throw '控件 ID 无效' }
        $children = @(Get-Children $element 120)
        $index = [int]$part
        if ($index -ge $children.Count) { throw '控件已变化，请重新读取界面' }
        $element = $children[$index]
      }
      return $element
    }
    if ($action -eq 'inspect') {
      $script:nodeCount = 0
      $result = @()
      for ($index = 0; $index -lt [Math]::Min($windows.Count, 15) -and $script:nodeCount -lt 120; $index++) {
        $result += Get-Node $windows.Item($index) "w$index" 0
      }
    } elseif ($action -eq 'find') {
      $script:findQuery = [string]$request.query
      if ([string]::IsNullOrWhiteSpace($script:findQuery) -or $script:findQuery.Length -gt 100) { throw '查找控件需要 1–100 字的名称' }
      $script:findCount = 0
      $script:findMatches = [System.Collections.ArrayList]::new()
      $script:findWatch = [Diagnostics.Stopwatch]::StartNew()
      function Find-Nodes($element, [string]$id, [int]$depth, [string]$selectableAncestor) {
        if ($script:findCount -ge 1200 -or $script:findMatches.Count -ge 20 -or $depth -gt 8 -or $script:findWatch.Elapsed.TotalSeconds -gt 12) { return }
        $script:findCount++
        $role = [string]$element.Current.ControlType.ProgrammaticName
        $name = [string]$element.Current.Name
        $selectPattern = $null
        if ($role -eq 'ControlType.DataItem' -or $role -eq 'ControlType.ListItem') {
          if ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selectPattern)) { $selectableAncestor = $id }
        }
        if ($name.IndexOf($script:findQuery, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $role.IndexOf($script:findQuery, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
          $rect=$element.Current.BoundingRectangle
          $match = @{ id = $id; role = $role; name = $name; bounds=@{x=$rect.X;y=$rect.Y;width=$rect.Width;height=$rect.Height} }
          if ($selectableAncestor) { $match.selectableAncestorId = $selectableAncestor }
          $valuePattern = $null
          if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern) -and -not $valuePattern.Current.IsReadOnly) { $match.canSetValue = $true }
          [void]$script:findMatches.Add($match)
        }
        if ($depth -ge 8 -or $script:findMatches.Count -ge 20 -or $script:findWatch.Elapsed.TotalSeconds -gt 12) { return }
        $children = @(Get-Children $element 120)
        for ($index = 0; $index -lt $children.Count -and $script:findCount -lt 1200 -and $script:findMatches.Count -lt 20 -and $script:findWatch.Elapsed.TotalSeconds -lt 12; $index++) {
          Find-Nodes $children[$index] "$id/$index" ($depth + 1) $selectableAncestor
        }
      }
      for ($index = 0; $index -lt [Math]::Min($windows.Count, 15) -and $script:findCount -lt 1200 -and $script:findMatches.Count -lt 20 -and $script:findWatch.Elapsed.TotalSeconds -lt 12; $index++) {
        Find-Nodes $windows.Item($index) "w$index" 0 ''
      }
      $result = @{ matches = @($script:findMatches.ToArray()); scanned = $script:findCount; truncated = ($script:findCount -ge 1200 -or $script:findWatch.Elapsed.TotalSeconds -ge 12) }
    } else {
      $element = Resolve-Element ([string]$request.elementId)
      if ($action -eq 'press') {
        $pattern = $null
        if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke() }
        elseif ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $pattern.Toggle() }
        elseif ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) { $pattern.Select() }
        else { throw '该控件不支持按下操作' }
        $result = @{ action = 'press'; elementId = [string]$request.elementId; name = $element.Current.Name }
      } elseif ($action -eq 'setValue') {
        $value = [string]$request.text
        if ($value.Length -gt 4000) { throw '输入文本不能超过 4000 字符' }
        $pattern = $null
        if (-not $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { throw '该控件不支持设置文本' }
        $pattern.SetValue($value)
        $result = @{ action = 'setValue'; elementId = [string]$request.elementId; name = $element.Current.Name }
      } elseif ($action -eq 'key') {
        if ([string]$request.key -ne 'Return') { throw '只支持经过确认的回车键' }
        $expected = [string]$request.expectedText
        if (-not $expected) { throw '没有待发送的文字' }
        $pattern = $null
        if (-not $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern) -or [string]$pattern.Current.Value -cne $expected) { throw '输入框内容与刚写入的文字不一致，已取消回车' }
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class LocalCodeForeground { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }'
        $target = Get-Process -Id $targetPid
        if ($target.MainWindowHandle -eq 0 -or -not [LocalCodeForeground]::SetForegroundWindow($target.MainWindowHandle)) { throw '无法将目标软件切换到前台，未发送回车' }
        Start-Sleep -Milliseconds 150
        if ([LocalCodeForeground]::GetForegroundWindow() -ne $target.MainWindowHandle) { throw '目标软件不是当前前台窗口，未发送回车' }
        $element.SetFocus()
        if (-not $element.Current.HasKeyboardFocus) { throw '无法确认聊天输入框获得焦点，未发送回车' }
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        Start-Sleep -Milliseconds 400
        $cleared = ([string]$pattern.Current.Value).Length -eq 0
        $result = @{ action = 'key'; key = 'Return'; inputCleared = $cleared; note = $(if ($cleared) { '输入框已清空；请核对会话中是否出现已发送消息' } else { '输入框未清空，可能未发送或软件设置了不同的发送快捷键' }) }
      } else { throw '不支持的操作' }
    }
  }
  @{ ok = $true; result = $result } | ConvertTo-Json -Depth 15 -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
