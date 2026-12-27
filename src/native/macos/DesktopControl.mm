/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <node_api.h>
#include <string>

static id attribute(AXUIElementRef element, CFStringRef name) {
  CFTypeRef value = nullptr;
  if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess) return nil;
  return CFBridgingRelease(value);
}

static NSDictionary *bounds(AXUIElementRef element) {
  id position=attribute(element,kAXPositionAttribute),size=attribute(element,kAXSizeAttribute);CGPoint p;CGSize s;
  if(!position||!size||CFGetTypeID((__bridge CFTypeRef)position)!=AXValueGetTypeID()||CFGetTypeID((__bridge CFTypeRef)size)!=AXValueGetTypeID())return @{};
  if(!AXValueGetValue((__bridge AXValueRef)position,(AXValueType)kAXValueCGPointType,&p)||!AXValueGetValue((__bridge AXValueRef)size,(AXValueType)kAXValueCGSizeType,&s))return @{};
  return @{ @"x":@(p.x),@"y":@(p.y),@"width":@(s.width),@"height":@(s.height) };
}
static NSArray *children(AXUIElementRef element) {
  id value = attribute(element, kAXChildrenAttribute);
  return [value isKindOfClass:[NSArray class]] ? value : @[];
}

static NSArray *windows(AXUIElementRef application) {
  id value = attribute(application, kAXWindowsAttribute);
  return [value isKindOfClass:[NSArray class]] ? value : @[];
}

static NSString *label(id value) {
  NSString *text = value ? [value description] : @"";
  return text.length > 300 ? [text substringToIndex:300] : text;
}

static NSDictionary *inspectNode(AXUIElementRef element, NSString *identifier, NSUInteger depth, NSUInteger *count, CFAbsoluteTime started) {
  AXUIElementSetMessagingTimeout(element, 0.7);
  ++*count;
  NSMutableDictionary *node = [@{ @"id": identifier,
    @"role": label(attribute(element, kAXRoleAttribute)),
    @"name": label(attribute(element, kAXTitleAttribute)),
    @"description": label(attribute(element, kAXDescriptionAttribute)) } mutableCopy];
  node[@"bounds"]=bounds(element);
  CFArrayRef availableActions = nullptr;
  if (AXUIElementCopyActionNames(element, &availableActions) == kAXErrorSuccess && availableActions) {
    node[@"actions"] = CFBridgingRelease(availableActions);
  }
  Boolean canSelect = false;
  if (AXUIElementIsAttributeSettable(element, kAXSelectedAttribute, &canSelect) == kAXErrorSuccess && canSelect) node[@"canSelect"] = @YES;
  NSString *value = label(attribute(element, kAXValueAttribute));
  if (value.length) node[@"value"] = value;
  if (depth < 5 && *count < 120 && CFAbsoluteTimeGetCurrent() - started < 8) {
    NSMutableArray *nodes = [NSMutableArray array];
    NSArray *items = children(element);
    for (NSUInteger index = 0; index < MIN(items.count, 40) && *count < 120 && CFAbsoluteTimeGetCurrent() - started < 8; index++) {
      [nodes addObject:inspectNode((__bridge AXUIElementRef)items[index], [identifier stringByAppendingFormat:@"/%lu", (unsigned long)index], depth + 1, count, started)];
    }
    node[@"children"] = nodes;
  }
  return node;
}

static void findNodes(AXUIElementRef element, NSString *identifier, NSString *query, NSString *selectableAncestor, NSUInteger depth, NSUInteger *count, CFAbsoluteTime started, NSMutableArray *matches) {
  if (*count >= 1200 || matches.count >= 20 || depth > 8 || CFAbsoluteTimeGetCurrent() - started > 12) return;
  ++*count;
  AXUIElementSetMessagingTimeout(element, 0.5);
  NSString *role = label(attribute(element, kAXRoleAttribute));
  NSString *name = label(attribute(element, kAXTitleAttribute));
  NSString *description = label(attribute(element, kAXDescriptionAttribute));
  NSString *value = label(attribute(element, kAXValueAttribute));
  Boolean canSelect = false;
  if ([role isEqualToString:@"AXRow"]) AXUIElementIsAttributeSettable(element, kAXSelectedAttribute, &canSelect);
  NSString *selectableId = canSelect ? identifier : selectableAncestor;
  if ([role localizedCaseInsensitiveContainsString:query] || [name localizedCaseInsensitiveContainsString:query] || [description localizedCaseInsensitiveContainsString:query] || [value localizedCaseInsensitiveContainsString:query]) {
    NSMutableDictionary *match = [@{ @"id": identifier, @"role": role, @"name": name, @"description": description } mutableCopy];
    match[@"bounds"]=bounds(element);
    CFArrayRef actions = nullptr;
    if (AXUIElementCopyActionNames(element, &actions) == kAXErrorSuccess && actions) match[@"actions"] = CFBridgingRelease(actions);
    if (canSelect) match[@"canSelect"] = @YES;
    if (selectableId) match[@"selectableAncestorId"] = selectableId;
    Boolean canSetValue = false;
    if (AXUIElementIsAttributeSettable(element, kAXValueAttribute, &canSetValue) == kAXErrorSuccess && canSetValue) match[@"canSetValue"] = @YES;
    if (value.length) match[@"value"] = value;
    [matches addObject:match];
  }
  if (depth >= 8 || matches.count >= 20 || CFAbsoluteTimeGetCurrent() - started > 12) return;
  NSArray *items = children(element);
  for (NSUInteger index = 0; index < MIN(items.count, 120) && *count < 1200 && matches.count < 20 && CFAbsoluteTimeGetCurrent() - started < 12; index++) {
    findNodes((__bridge AXUIElementRef)items[index], [identifier stringByAppendingFormat:@"/%lu", (unsigned long)index], query, selectableId, depth + 1, count, started, matches);
  }
}

static NSDictionary *runRequest(NSDictionary *request) {
  NSString *action = request[@"action"];
  if (![action isKindOfClass:[NSString class]]) return @{ @"ok": @NO, @"error": @"缺少操作名称" };
  if ([action isEqualToString:@"list"]) {
    NSMutableArray *result = [NSMutableArray array];
    for (NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications) {
      if (app.activationPolicy != NSApplicationActivationPolicyRegular) continue;
      [result addObject:@{ @"pid": @(app.processIdentifier), @"name": app.localizedName ?: @"",
        @"bundleId": app.bundleIdentifier ?: @"", @"active": @(app.isActive) }];
    }
    return @{ @"ok": @YES, @"result": result };
  }
  NSNumber *pid = request[@"pid"];
  if (![pid isKindOfClass:[NSNumber class]] || pid.intValue <= 0) return @{ @"ok": @NO, @"error": @"请选择有效的进程 PID" };
  NSDictionary *options = @{ (__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES };
  if (!AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options)) {
    return @{ @"ok": @NO, @"error": @"Local Code Studio 主程序尚无辅助功能权限；请在系统设置中确认授权后完全退出并重新打开应用" };
  }
  if ([@[@"activate",@"shortcut",@"click",@"drag"] containsObject:action]) {
    NSRunningApplication *target=[NSRunningApplication runningApplicationWithProcessIdentifier:pid.intValue];
    if(!target||![target activateWithOptions:NSApplicationActivateIgnoringOtherApps])return @{ @"ok":@NO,@"error":@"无法激活目标软件" };
    [NSThread sleepForTimeInterval:0.2];
    if(!target.isActive)return @{ @"ok":@NO,@"error":@"目标软件未获得前台焦点" };
    if([action isEqualToString:@"shortcut"]) {
      NSDictionary *keys=@{@"A":@0,@"S":@1,@"D":@2,@"F":@3,@"H":@4,@"G":@5,@"Z":@6,@"X":@7,@"C":@8,@"V":@9,@"B":@11,@"Q":@12,@"W":@13,@"E":@14,@"R":@15,@"Y":@16,@"T":@17,@"1":@18,@"2":@19,@"3":@20,@"4":@21,@"6":@22,@"5":@23,@"9":@25,@"7":@26,@"8":@28,@"0":@29,@"O":@31,@"U":@32,@"I":@34,@"P":@35,@"Return":@36,@"L":@37,@"J":@38,@"K":@40,@"N":@45,@"M":@46,@"Tab":@48,@"Space":@49,@"Backspace":@51,@"Escape":@53,@"Delete":@117,@"Home":@115,@"End":@119,@"Left":@123,@"Right":@124,@"Down":@125,@"Up":@126,@"F1":@122,@"F2":@120,@"F3":@99,@"F4":@118,@"F5":@96,@"F6":@97,@"F7":@98,@"F8":@100,@"F9":@101,@"F10":@109,@"F11":@103,@"F12":@111};
      NSArray *parts=[request[@"key"] componentsSeparatedByString:@"+"];NSNumber *code=keys[parts.lastObject];if(!code)return @{ @"ok":@NO,@"error":@"不支持的快捷键" };
      CGEventFlags flags=0;for(NSString *part in parts){if([part isEqualToString:@"CMD"]||[part isEqualToString:@"SUPER"])flags|=kCGEventFlagMaskCommand;if([part isEqualToString:@"CTRL"])flags|=kCGEventFlagMaskControl;if([part isEqualToString:@"ALT"])flags|=kCGEventFlagMaskAlternate;if([part isEqualToString:@"SHIFT"])flags|=kCGEventFlagMaskShift;}
      CGEventRef down=CGEventCreateKeyboardEvent(NULL,code.unsignedShortValue,true),up=CGEventCreateKeyboardEvent(NULL,code.unsignedShortValue,false);if(!down||!up){if(down)CFRelease(down);if(up)CFRelease(up);return @{ @"ok":@NO,@"error":@"无法创建键盘事件" };}CGEventSetFlags(down,flags);CGEventSetFlags(up,flags);CGEventPost(kCGHIDEventTap,down);CGEventPost(kCGHIDEventTap,up);CFRelease(down);CFRelease(up);
    }else if([action isEqualToString:@"click"]||[action isEqualToString:@"drag"]) {
      CGPoint start=CGPointMake([request[@"x"] doubleValue],[request[@"y"] doubleValue]);
      CGEventRef down=CGEventCreateMouseEvent(NULL,kCGEventLeftMouseDown,start,kCGMouseButtonLeft);CGEventPost(kCGHIDEventTap,down);CFRelease(down);
      CGPoint finish=start;if([action isEqualToString:@"drag"]){finish=CGPointMake([request[@"toX"] doubleValue],[request[@"toY"] doubleValue]);for(int i=1;i<=16;i++){CGPoint p=CGPointMake(start.x+(finish.x-start.x)*i/16,start.y+(finish.y-start.y)*i/16);CGEventRef move=CGEventCreateMouseEvent(NULL,kCGEventLeftMouseDragged,p,kCGMouseButtonLeft);CGEventPost(kCGHIDEventTap,move);CFRelease(move);[NSThread sleepForTimeInterval:0.015];}}
      CGEventRef up=CGEventCreateMouseEvent(NULL,kCGEventLeftMouseUp,finish,kCGMouseButtonLeft);CGEventPost(kCGHIDEventTap,up);CFRelease(up);
    }
    return @{ @"ok":@YES,@"result":@{@"action":action,@"eventsDispatched":@YES,@"note":@"已发送系统输入事件，请重新读取界面确认结果"} };
  }
  AXUIElementRef application = AXUIElementCreateApplication(pid.intValue);
  AXUIElementSetMessagingTimeout(application, 0.7);
  NSArray *appWindows = windows(application);
  if ([action isEqualToString:@"inspect"]) {
    NSMutableArray *result = [NSMutableArray array];
    NSUInteger count = 0;
    CFAbsoluteTime started = CFAbsoluteTimeGetCurrent();
    for (NSUInteger index = 0; index < MIN(appWindows.count, 15) && count < 120 && CFAbsoluteTimeGetCurrent() - started < 8; index++) {
      [result addObject:inspectNode((__bridge AXUIElementRef)appWindows[index], [NSString stringWithFormat:@"w%lu", (unsigned long)index], 0, &count, started)];
    }
    CFRelease(application);
    return @{ @"ok": @YES, @"result": result };
  }
  if ([action isEqualToString:@"find"]) {
    NSString *query = request[@"query"];
    if (![query isKindOfClass:[NSString class]] || query.length == 0 || query.length > 100) {
      CFRelease(application);
      return @{ @"ok": @NO, @"error": @"请输入 1–100 字的控件名称" };
    }
    NSMutableArray *matches = [NSMutableArray array];
    NSUInteger count = 0;
    CFAbsoluteTime started = CFAbsoluteTimeGetCurrent();
    for (NSUInteger index = 0; index < MIN(appWindows.count, 15) && count < 1200 && matches.count < 20 && CFAbsoluteTimeGetCurrent() - started < 12; index++) {
      findNodes((__bridge AXUIElementRef)appWindows[index], [NSString stringWithFormat:@"w%lu", (unsigned long)index], query, nil, 0, &count, started, matches);
    }
    CFRelease(application);
    return @{ @"ok": @YES, @"result": @{ @"matches": matches, @"scanned": @(count), @"truncated": @(count >= 1200 || CFAbsoluteTimeGetCurrent() - started >= 12) } };
  }
  NSString *identifier = request[@"elementId"];
  NSArray *parts = [identifier isKindOfClass:[NSString class]] ? [identifier componentsSeparatedByString:@"/"] : @[];
  if (!parts.count || ![parts[0] hasPrefix:@"w"]) { CFRelease(application); return @{ @"ok": @NO, @"error": @"控件 ID 无效" }; }
  NSInteger windowIndex = [[parts[0] substringFromIndex:1] integerValue];
  if (windowIndex < 0 || windowIndex >= (NSInteger)appWindows.count) { CFRelease(application); return @{ @"ok": @NO, @"error": @"窗口已变化，请重新读取界面" }; }
  AXUIElementRef element = (AXUIElementRef)CFRetain((__bridge CFTypeRef)appWindows[windowIndex]);
  for (NSUInteger index = 1; index < parts.count; index++) {
    NSArray *items = children(element);
    NSInteger childIndex = [parts[index] integerValue];
    if (childIndex < 0 || childIndex >= (NSInteger)items.count) { CFRelease(element); CFRelease(application); return @{ @"ok": @NO, @"error": @"控件已变化，请重新读取界面" }; }
    AXUIElementRef child = (AXUIElementRef)CFRetain((__bridge CFTypeRef)items[childIndex]);
    CFRelease(element);
    element = child;
  }
  AXUIElementSetMessagingTimeout(element, 0.7);
  if ([action isEqualToString:@"describe"]) {
    CFArrayRef availableActions = nullptr;
    NSArray *actions = AXUIElementCopyActionNames(element, &availableActions) == kAXErrorSuccess && availableActions ? CFBridgingRelease(availableActions) : @[];
    Boolean canSelect = false, canSetValue = false, canFocus = false;
    AXUIElementIsAttributeSettable(element, kAXSelectedAttribute, &canSelect);
    AXUIElementIsAttributeSettable(element, kAXValueAttribute, &canSetValue);
    AXUIElementIsAttributeSettable(element, kAXFocusedAttribute, &canFocus);
    NSMutableDictionary *data = [@{ @"id": identifier, @"role": label(attribute(element, kAXRoleAttribute)), @"name": label(attribute(element, kAXTitleAttribute)), @"actions": actions, @"canSelect": @(canSelect), @"canSetValue": @(canSetValue), @"canFocus": @(canFocus) } mutableCopy];
    AXValueRef position = (__bridge AXValueRef)attribute(element, kAXPositionAttribute);
    AXValueRef size = (__bridge AXValueRef)attribute(element, kAXSizeAttribute);
    CGPoint point; CGSize dimensions;
    if (position && size && AXValueGetValue(position, kAXValueTypeCGPoint, &point) && AXValueGetValue(size, kAXValueTypeCGSize, &dimensions)) {
      data[@"frame"] = @{ @"x": @(point.x), @"y": @(point.y), @"width": @(dimensions.width), @"height": @(dimensions.height) };
    }
    CFRelease(element); CFRelease(application);
    return @{ @"ok": @YES, @"result": data };
  }
  if ([action isEqualToString:@"key"]) {
    NSString *expected = request[@"expectedText"];
    id current = attribute(element, kAXValueAttribute);
    if (![request[@"key"] isEqualToString:@"Return"] || ![expected isKindOfClass:[NSString class]] || expected.length == 0 || ![current isKindOfClass:[NSString class]] || ![current isEqualToString:expected]) {
      CFRelease(element); CFRelease(application);
      return @{ @"ok": @NO, @"error": @"输入框内容与刚写入的文字不一致，已取消回车" };
    }
    NSRunningApplication *target = [NSRunningApplication runningApplicationWithProcessIdentifier:pid.intValue];
    if (!target || ![target activateWithOptions:0]) {
      CFRelease(element); CFRelease(application);
      return @{ @"ok": @NO, @"error": @"无法将目标软件切换到前台，未发送回车" };
    }
    [NSThread sleepForTimeInterval:0.15];
    if (NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier != pid.intValue) {
      CFRelease(element); CFRelease(application);
      return @{ @"ok": @NO, @"error": @"目标软件不是当前前台窗口，未发送回车" };
    }
    AXError focusStatus = AXUIElementSetAttributeValue(element, kAXFocusedAttribute, kCFBooleanTrue);
    id focused = attribute(application, kAXFocusedUIElementAttribute);
    if (focusStatus != kAXErrorSuccess || !focused || !CFEqual((__bridge CFTypeRef)focused, element)) {
      CFRelease(element); CFRelease(application);
      return @{ @"ok": @NO, @"error": @"无法确认聊天输入框获得焦点，未发送回车" };
    }
    CGEventRef down = CGEventCreateKeyboardEvent(nullptr, 36, true);
    CGEventRef up = CGEventCreateKeyboardEvent(nullptr, 36, false);
    if (!down || !up) {
      if (down) CFRelease(down); if (up) CFRelease(up);
      CFRelease(element); CFRelease(application);
      return @{ @"ok": @NO, @"error": @"无法创建回车按键事件" };
    }
    CGEventPost(kCGHIDEventTap, down);
    CGEventPost(kCGHIDEventTap, up);
    CFRelease(down); CFRelease(up);
    [NSThread sleepForTimeInterval:0.4];
    id after = attribute(element, kAXValueAttribute);
    BOOL cleared = [after isKindOfClass:[NSString class]] && ((NSString *)after).length == 0;
    CFRelease(element); CFRelease(application);
    return @{ @"ok": @YES, @"result": @{ @"action": @"key", @"key": @"Return", @"inputCleared": @(cleared), @"note": cleared ? @"输入框已清空；请核对会话中是否出现已发送消息" : @"输入框未清空，可能未发送或微信设置了不同的发送快捷键" } };
  }
  AXError status = kAXErrorActionUnsupported;
  if ([action isEqualToString:@"press"]) {
    Boolean canSelect = false;
    AXUIElementIsAttributeSettable(element, kAXSelectedAttribute, &canSelect);
    CFArrayRef availableActions = nullptr;
    BOOL canPress = AXUIElementCopyActionNames(element, &availableActions) == kAXErrorSuccess && availableActions && [(__bridge NSArray *)availableActions containsObject:(__bridge NSString *)kAXPressAction];
    if (availableActions) CFRelease(availableActions);
    if (canPress) status = AXUIElementPerformAction(element, kAXPressAction);
    else if (canSelect) status = AXUIElementSetAttributeValue(element, kAXSelectedAttribute, kCFBooleanTrue);
  }
  else if ([action isEqualToString:@"setValue"]) status = AXUIElementSetAttributeValue(element, kAXValueAttribute, (__bridge CFTypeRef)request[@"text"]);
  NSDictionary *result = status == kAXErrorSuccess
    ? @{ @"ok": @YES, @"result": @{ @"action": action, @"elementId": identifier, @"name": label(attribute(element, kAXTitleAttribute)) } }
    : @{ @"ok": @NO, @"error": [NSString stringWithFormat:@"控件操作失败（AX 错误 %d）。微信等软件可能未公开该控件的按下或文本设置能力", status] };
  CFRelease(element);
  CFRelease(application);
  return result;
}

struct Work {
  napi_async_work task;
  napi_deferred deferred;
  std::string input;
  std::string output;
  std::string error;
};

static void execute(napi_env, void *data) {
  Work *work = static_cast<Work *>(data);
  @autoreleasepool {
    @try {
      NSData *input = [[NSString stringWithUTF8String:work->input.c_str()] dataUsingEncoding:NSUTF8StringEncoding];
      NSDictionary *request = [NSJSONSerialization JSONObjectWithData:input options:0 error:nil];
      NSDictionary *result = runRequest(request);
      NSData *output = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
      work->output.assign((const char *)output.bytes, output.length);
    } @catch (NSException *exception) { work->error = exception.reason.UTF8String ?: "桌面辅助程序出错"; }
  }
}

static void complete(napi_env env, napi_status status, void *data) {
  Work *work = static_cast<Work *>(data);
  napi_value value;
  if (status != napi_ok || !work->error.empty()) {
    const std::string message = work->error.empty() ? "桌面操作已取消" : work->error;
    napi_value text;
    napi_create_string_utf8(env, message.c_str(), NAPI_AUTO_LENGTH, &text);
    napi_create_error(env, nullptr, text, &value);
    napi_reject_deferred(env, work->deferred, value);
  } else {
    napi_create_string_utf8(env, work->output.c_str(), work->output.length(), &value);
    napi_resolve_deferred(env, work->deferred, value);
  }
  napi_delete_async_work(env, work->task);
  delete work;
}

static napi_value run(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  size_t size = 0;
  if (count != 1 || napi_get_value_string_utf8(env, args[0], nullptr, 0, &size) != napi_ok || size > 12000) {
    napi_throw_type_error(env, nullptr, "桌面操作参数无效");
    return nullptr;
  }
  Work *work = new Work();
  work->input.resize(size + 1);
  napi_get_value_string_utf8(env, args[0], work->input.data(), size + 1, &size);
  work->input.resize(size);
  napi_value promise, name;
  napi_create_promise(env, &work->deferred, &promise);
  napi_create_string_utf8(env, "DesktopControl", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, execute, complete, work, &work->task);
  napi_queue_async_work(env, work->task);
  return promise;
}

static napi_value init(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "run", NAPI_AUTO_LENGTH, run, nullptr, &function);
  napi_set_named_property(env, exports, "run", function);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
