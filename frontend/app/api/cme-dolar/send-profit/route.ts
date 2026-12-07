import { NextResponse } from 'next/server';
import { spawn } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function buildPsScript(tmpFilePath: string): string {
  const escapedPath = tmpFilePath.replace(/'/g, "''");
  return `
$ErrorActionPreference = 'Stop'
$tmpPath = '${escapedPath}'
$code = [System.IO.File]::ReadAllText($tmpPath, [System.Text.Encoding]::UTF8)
if ([string]::IsNullOrWhiteSpace($code)) {
  Write-Output '{"ok":false,"error":"Codigo NTSL vazio."}'
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms
$clipOk = $false
for ($i = 0; $i -lt 3; $i++) {
  try {
    [System.Windows.Forms.Clipboard]::SetText($code)
    $clipOk = $true
    break
  } catch {
    Start-Sleep -Milliseconds 60
  }
}
if (-not $clipOk) {
  Set-Clipboard -Value $code
}

Add-Type @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class ProfitEditorFinder {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X, Y; }

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT pt);

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder strText, int maxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  static string GetWinText(IntPtr hWnd) {
    int len = GetWindowTextLength(hWnd);
    if (len <= 0) return "";
    StringBuilder sb = new StringBuilder(len + 1);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }

  static string GetWinClass(IntPtr hWnd) {
    StringBuilder c = new StringBuilder(128);
    GetClassName(hWnd, c, c.Capacity);
    return c.ToString();
  }

  public static Tuple<IntPtr, IntPtr, string, string> FindEditor() {
    IntPtr bestTop = IntPtr.Zero;
    IntPtr bestTarget = IntPtr.Zero;
    string bestDesc = "";
    int bestScore = 99;
    var diag = new System.Collections.Generic.List<string>();

    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;

      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (!procName.Contains("profit")) return true;

      string topTitle = GetWinText(hWnd);
      string topCls = GetWinClass(hWnd);
      string lowTop = topTitle.ToLowerInvariant();
      string lowTopCls = topCls.ToLowerInvariant();

      if (lowTopCls != "tprofitchartform" && lowTopCls != "tapplication" && lowTopCls != "tcustomhintform" &&
          (lowTop.Contains("macro_dolar") || lowTop.Contains("editor") || lowTop.Contains("cmeweb") || lowTop.Contains("cmeproft") || lowTop.Contains("cmeprofit") || lowTopCls.Contains("editor") || lowTopCls.Contains("strategy"))) {
        if (1 < bestScore) {
          bestScore = 1;
          bestTop = hWnd;
          bestTarget = hWnd;
          bestDesc = topTitle + " (" + topCls + ")";
        }
      }

      EnumChildWindows(hWnd, delegate(IntPtr child, IntPtr lp) {
        if (!IsWindowVisible(child)) return true;
        RECT r;
        if (!GetWindowRect(child, out r)) return true;
        int w = r.Right - r.Left;
        int h = r.Bottom - r.Top;
        if (w < 180 || h < 120) return true;

        string ct = GetWinText(child);
        string cc = GetWinClass(child);
        string lct = ct.ToLowerInvariant();
        string lcc = cc.ToLowerInvariant();

        if (diag.Count < 25) {
          diag.Add((string.IsNullOrEmpty(ct) ? "-" : ct) + "[" + cc + ":" + w + "x" + h + "]");
        }

        int score = 99;
        if (lcc.Contains("synedit") || lcc.Contains("scintilla") || lcc.Contains("codeeditor")) {
          score = 0;
        } else if (lct.Contains("macro_dolar") || lct.Contains("editor") || lct.Contains("cmeweb") || lct.Contains("cmeproft") || lct.Contains("cmeprofit") || lcc.Contains("editor") || lcc.Contains("strategy")) {
          score = 2;
        } else if (lcc.Contains("chrome_renderwidgethosthwnd") || lcc.Contains("chrome_widgetwin")) {
          score = 3;
        }

        if (score < bestScore) {
          bestScore = score;
          bestTop = hWnd;
          bestTarget = child;
          bestDesc = (string.IsNullOrEmpty(ct) ? cc : ct) + " (" + cc + ")";
        }
        return true;
      }, IntPtr.Zero);

      return true;
    }, IntPtr.Zero);

    return Tuple.Create(bestTop, bestTarget, bestDesc, string.Join(", ", diag));
  }

  public static Tuple<IntPtr, IntPtr, string> FindMinimizedEditor() {
    IntPtr foundTop = IntPtr.Zero;
    IntPtr foundChild = IntPtr.Zero;
    string foundDesc = "";

    // Pass 1: Janelas top-level do Profit (exclui TProfitChartForm, hints e menus)
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (!procName.Contains("profit")) return true;

      string topTitle = GetWinText(hWnd);
      string topCls = GetWinClass(hWnd);
      string lowTop = topTitle.ToLowerInvariant();
      string lowTopCls = topCls.ToLowerInvariant();

      if (lowTopCls == "tprofitchartform" || lowTopCls == "tapplication" || lowTopCls == "tcustomhintform" || lowTopCls == "thintonboardingform" || lowTopCls == "tmainmenuform") {
        return true;
      }

      bool matchesTopName = lowTop.Contains("editor") || lowTop.Contains("estrateg") || lowTop.Contains("estratég") || lowTop.Contains("macro_dolar") || lowTop.Contains("cmeweb") || lowTop.Contains("cmeproft") || lowTop.Contains("cmeprofit");
      bool matchesTopClass = lowTopCls.Contains("editor") || lowTopCls.Contains("strategy");
      if (matchesTopName || matchesTopClass) {
        foundTop = hWnd;
        foundChild = hWnd;
        foundDesc = topTitle + " (" + topCls + ")";
        return false;
      }

      bool hasCodeChild = false;
      EnumChildWindows(hWnd, delegate(IntPtr child, IntPtr lp) {
        string lcc = GetWinClass(child).ToLowerInvariant();
        if (lcc.Contains("synedit") || lcc.Contains("scintilla") || lcc.Contains("codeeditor")) {
          hasCodeChild = true;
          return false;
        }
        return true;
      }, IntPtr.Zero);

      if (hasCodeChild) {
        foundTop = hWnd;
        foundChild = hWnd;
        foundDesc = topTitle + " (" + topCls + ")";
        return false;
      }
      return true;
    }, IntPtr.Zero);

    if (foundTop != IntPtr.Zero) {
      return Tuple.Create(foundTop, foundChild, foundDesc);
    }

    // Pass 2: Sub-janelas MDI ou SynEdit/Scintilla reais dentro de TProfitChartForm (nunca botoes de toolbar)
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (!procName.Contains("profit")) return true;

      string lowTopCls = GetWinClass(hWnd).ToLowerInvariant();
      if (lowTopCls != "tprofitchartform") return true;

      EnumChildWindows(hWnd, delegate(IntPtr child, IntPtr lp) {
        string ct = GetWinText(child);
        string cc = GetWinClass(child);
        string lct = ct.ToLowerInvariant();
        string lcc = cc.ToLowerInvariant();

        bool isCodeControl = lcc.Contains("synedit") || lcc.Contains("scintilla") || lcc.Contains("codeeditor") || lcc.Contains("strategyeditor");
        bool isEditorMdi = lcc.Contains("mdiform") && (lct.Contains("editor") || lct.Contains("macro_dolar") || lct.Contains("cmeweb") || lct.Contains("cmeproft") || lct.Contains("cmeprofit"));
        if (isCodeControl || isEditorMdi) {
          foundTop = hWnd;
          foundChild = child;
          foundDesc = (string.IsNullOrEmpty(ct) ? cc : ct) + " (" + cc + ")";
          return false;
        }
        return true;
      }, IntPtr.Zero);

      return foundTop == IntPtr.Zero;
    }, IntPtr.Zero);

    return Tuple.Create(foundTop, foundChild, foundDesc);
  }

  public static string DumpTopProfitWindows() {
    var list = new System.Collections.Generic.List<string>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (!procName.Contains("profit")) return true;
      string t = GetWinText(hWnd);
      string c = GetWinClass(hWnd);
      if (c.Equals("TCustomHintForm", StringComparison.OrdinalIgnoreCase)) return true;
      if (!IsWindowVisible(hWnd) && !IsIconic(hWnd)) return true;
      list.Add((string.IsNullOrEmpty(t) ? "-" : t) + "[" + c + "|v=" + (IsWindowVisible(hWnd) ? "1" : "0") + "|i=" + (IsIconic(hWnd) ? "1" : "0") + "]");
      return list.Count < 25;
    }, IntPtr.Zero);
    return string.Join(", ", list);
  }

  public static bool IsProfitHwnd(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    uint pid = 0;
    GetWindowThreadProcessId(hWnd, out pid);
    if (pid == 0) return false;
    try {
      string pname = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
      return pname.Contains("profit");
    } catch { return false; }
  }

  public static bool IsProfitOrChildOf(IntPtr hit, IntPtr expectedTop) {
    if (hit == IntPtr.Zero) return false;
    if (IsProfitHwnd(hit) || hit == expectedTop) return true;
    IntPtr root = GetAncestor(hit, 2); // GA_ROOT
    return root != IntPtr.Zero && (root == expectedTop || IsProfitHwnd(root));
  }

  public static bool IsForegroundProfit() {
    return IsProfitHwnd(GetForegroundWindow());
  }

  public static string GetForegroundInfo() {
    IntPtr fg = GetForegroundWindow();
    if (fg == IntPtr.Zero) return "none";
    uint pid = 0;
    GetWindowThreadProcessId(fg, out pid);
    string pname = "unknown";
    try { if (pid != 0) pname = Process.GetProcessById((int)pid).ProcessName; } catch {}
    string title = GetWinText(fg);
    return pname + " | " + title;
  }

  public static void PinTopMost(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return;
    SetWindowPos(hWnd, (IntPtr)(-1), 0, 0, 0, 0, 0x0043);
  }

  public static void UnpinTopMost(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return;
    SetWindowPos(hWnd, (IntPtr)(-2), 0, 0, 0, 0, 0x0043);
  }

  public static bool ForceForeground(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    if (IsIconic(hWnd)) {
      ShowWindow(hWnd, 9);
      System.Threading.Thread.Sleep(150);
    }
    IntPtr fg = GetForegroundWindow();
    uint curThread = GetCurrentThreadId();
    uint tmpPid = 0;
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out tmpPid) : 0;
    uint tgtThread = GetWindowThreadProcessId(hWnd, out tmpPid);
    bool attachedFg = false;
    bool attachedTgt = false;
    try {
      if (fgThread != 0 && fgThread != curThread) {
        attachedFg = AttachThreadInput(curThread, fgThread, true);
      }
      if (tgtThread != 0 && tgtThread != curThread && tgtThread != fgThread) {
        attachedTgt = AttachThreadInput(curThread, tgtThread, true);
      }
      keybd_event(0x12, 0, 0, UIntPtr.Zero);
      keybd_event(0x12, 0, 2, UIntPtr.Zero);
      PinTopMost(hWnd);
      BringWindowToTop(hWnd);
      SetForegroundWindow(hWnd);
    } finally {
      if (attachedTgt) AttachThreadInput(curThread, tgtThread, false);
      if (attachedFg) AttachThreadInput(curThread, fgThread, false);
    }
    System.Threading.Thread.Sleep(180);
    return IsForegroundProfit();
  }

  public static void RestoreEditorWindow(IntPtr topHwnd, IntPtr childHwnd) {
    if (topHwnd == IntPtr.Zero) return;
    ForceForeground(topHwnd);

    if (childHwnd != IntPtr.Zero && childHwnd != topHwnd) {
      IntPtr parent = GetParent(childHwnd);
      if (parent != IntPtr.Zero && GetWinClass(parent).ToLowerInvariant().Contains("mdiclient")) {
        PostMessage(parent, 0x0223, childHwnd, IntPtr.Zero); // WM_MDIRESTORE
      }
      PostMessage(childHwnd, 0x0112, (IntPtr)0xF120, IntPtr.Zero); // WM_SYSCOMMAND SC_RESTORE
      ShowWindow(childHwnd, 9);
    } else {
      ShowWindow(topHwnd, 9);
      System.Threading.Thread.Sleep(150);
      ForceForeground(topHwnd);
    }
  }

  public static Tuple<IntPtr, string> FindMainProfit() {
    IntPtr mainHwnd = IntPtr.Zero;
    string mainTitle = "";
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (!procName.Contains("profit")) return true;
      string cls = GetWinClass(hWnd).ToLowerInvariant();
      if (cls == "tprofitchartform") {
        mainHwnd = hWnd;
        mainTitle = GetWinText(hWnd);
        return false;
      }
      if (mainHwnd == IntPtr.Zero && cls != "tapplication") {
        mainHwnd = hWnd;
        mainTitle = GetWinText(hWnd);
      }
      return true;
    }, IntPtr.Zero);
    return Tuple.Create(mainHwnd, mainTitle);
  }

  public static string SafeClickEditor(IntPtr targetHwnd, IntPtr topHwnd) {
    SetProcessDPIAware();
    IntPtr[] hwnds;
    double[] xs;
    double[] ys;
    if (targetHwnd != IntPtr.Zero && targetHwnd != topHwnd) {
      hwnds = new IntPtr[] { targetHwnd, targetHwnd, targetHwnd, topHwnd, topHwnd };
      xs = new double[] { 0.45, 0.30, 0.50, 0.14, 0.12 };
      ys = new double[] { 0.45, 0.35, 0.50, 0.40, 0.35 };
    } else {
      hwnds = new IntPtr[] { topHwnd, topHwnd, topHwnd, topHwnd };
      xs = new double[] { 0.14, 0.12, 0.16, 0.10 };
      ys = new double[] { 0.40, 0.35, 0.50, 0.45 };
    }
    string lastDiag = "";
    for (int i = 0; i < hwnds.Length; i++) {
      IntPtr hw = hwnds[i];
      if (hw == IntPtr.Zero) continue;
      RECT r;
      if (!GetWindowRect(hw, out r)) continue;
      int w = r.Right - r.Left;
      int h = r.Bottom - r.Top;
      if (w <= 10 || h <= 10) continue;
      int cx = r.Left + (int)(w * xs[i]);
      int cy = r.Top + (int)(h * ys[i]);
      POINT pt = new POINT { X = cx, Y = cy };
      IntPtr hit = WindowFromPoint(pt);
      if (IsProfitOrChildOf(hit, topHwnd)) {
        SetCursorPos(cx, cy);
        System.Threading.Thread.Sleep(60);
        mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(40);
        mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
        return "OK@" + cx + "," + cy;
      }
      string hitProc = "none";
      string hitCls = "";
      if (hit != IntPtr.Zero) {
        uint hpid = 0;
        GetWindowThreadProcessId(hit, out hpid);
        try { if (hpid != 0) hitProc = Process.GetProcessById((int)hpid).ProcessName; } catch {}
        hitCls = GetWinClass(hit);
      }
      lastDiag = "rect=" + r.Left + "," + r.Top + "," + r.Right + "," + r.Bottom + " hit=" + hitProc + "(" + hitCls + ")";
    }
    return "MISS:" + GetForegroundInfo() + (lastDiag != "" ? " [" + lastDiag + "]" : "");
  }

  public static IntPtr FindJarvisWindow() {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == 0) return true;
      string pname = "";
      try { pname = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
      if (pname == "electron") {
        RECT r;
        if (GetWindowRect(hWnd, out r) && (r.Right - r.Left) > 200 && (r.Bottom - r.Top) > 150) {
          found = hWnd;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static void SendCtrlKey(byte vk) {
    const byte VK_CONTROL = 0x11;
    const uint KEYEVENTF_KEYUP = 0x0002;
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(50);
    keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
"@

[ProfitEditorFinder]::SetProcessDPIAware() | Out-Null
$script:jarvisHwnd = [ProfitEditorFinder]::GetForegroundWindow()
if ($script:jarvisHwnd -eq [IntPtr]::Zero -or [ProfitEditorFinder]::IsProfitHwnd($script:jarvisHwnd)) {
  $script:jarvisHwnd = [ProfitEditorFinder]::FindJarvisWindow()
}
$script:minimizedJarvis = $false

$res = [ProfitEditorFinder]::FindEditor()
$topHwnd = $res.Item1
$targetHwnd = $res.Item2
$desc = $res.Item3
$diag = $res.Item4

# 1. Se o Editor estiver minimizado ou oculto, restaura direto via Win32 (sem usar Ctrl+Shift+E)
if ($topHwnd -eq [IntPtr]::Zero -or $targetHwnd -eq [IntPtr]::Zero) {
  $minRes = [ProfitEditorFinder]::FindMinimizedEditor()
  if ($minRes.Item1 -ne [IntPtr]::Zero -and $minRes.Item2 -ne [IntPtr]::Zero) {
    [ProfitEditorFinder]::RestoreEditorWindow($minRes.Item1, $minRes.Item2)
    Start-Sleep -Milliseconds 350
    $res = [ProfitEditorFinder]::FindEditor()
    $topHwnd = $res.Item1
    $targetHwnd = $res.Item2
    $desc = $res.Item3
    $diag = $res.Item4
  }
}

# 2. Se o Editor estiver fechado, tenta abrir pelo menu do Profit (Estrategias -> Editor de Estrategias) via UI Automation (sem Ctrl+Shift+E)
if ($topHwnd -eq [IntPtr]::Zero -or $targetHwnd -eq [IntPtr]::Zero) {
  $main = [ProfitEditorFinder]::FindMainProfit()
  if ($main.Item1 -ne [IntPtr]::Zero) {
    [ProfitEditorFinder]::ShowWindow($main.Item1, 9) | Out-Null
    [ProfitEditorFinder]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
    [ProfitEditorFinder]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [ProfitEditorFinder]::SetForegroundWindow($main.Item1) | Out-Null
    Start-Sleep -Milliseconds 200
    try {
      Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
      $winEl = [System.Windows.Automation.AutomationElement]::FromHandle($main.Item1)
      if ($null -ne $winEl) {
        $allEls = $winEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        $menuTarget = $null
        foreach ($el in $allEls) {
          $nm = ""
          try { $nm = [string]$el.Current.Name } catch {}
          if ($nm -match '^Estrat[eé]gias?$') {
            $menuTarget = $el
            break
          }
        }
        if ($null -ne $menuTarget) {
          $opened = $false
          try {
            $exp = $menuTarget.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
            if ($null -ne $exp) { $exp.Expand(); $opened = $true }
          } catch {}
          if (-not $opened) {
            try {
              $inv = $menuTarget.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
              if ($null -ne $inv) { $inv.Invoke(); $opened = $true }
            } catch {}
          }
          if ($opened) {
            Start-Sleep -Milliseconds 280
            $rootEls = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            foreach ($re in $rootEls) {
              $rnm = ""
              try { $rnm = [string]$re.Current.Name } catch {}
              if ($rnm -match 'Editor de Estrat[eé]gias') {
                try {
                  $rinv = $re.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
                  if ($null -ne $rinv) { $rinv.Invoke(); break }
                } catch {}
              }
            }
          }
        }
      }
    } catch {}

    for ($attempt = 0; $attempt -lt 8; $attempt++) {
      Start-Sleep -Milliseconds 250
      $res = [ProfitEditorFinder]::FindEditor()
      $topHwnd = $res.Item1
      $targetHwnd = $res.Item2
      $desc = $res.Item3
      $diag = $res.Item4
      if ($topHwnd -ne [IntPtr]::Zero -and $targetHwnd -ne [IntPtr]::Zero) {
        Start-Sleep -Milliseconds 350
        break
      }
    }
  }
}

if ($topHwnd -eq [IntPtr]::Zero -or $targetHwnd -eq [IntPtr]::Zero) {
  $topDump = [ProfitEditorFinder]::DumpTopProfitWindows()
  $escapedDiag = ($diag + " | TOP: " + $topDump).Replace('"', '\"')
  Write-Output "{""ok"":false,""error"":""Editor de Estrategias nao encontrado no Profit (deixe o Editor aberto em segundo plano — atalho Ctrl+Shift+E foi desativado para nao conflitar com a AMD). Controles Profit: $escapedDiag""}"
  exit 0
}

$wasMax = [ProfitEditorFinder]::IsZoomed($topHwnd)
$origRect = New-Object ProfitEditorFinder+RECT
[ProfitEditorFinder]::GetWindowRect($topHwnd, [ref]$origRect) | Out-Null
if ([ProfitEditorFinder]::IsIconic($topHwnd)) {
  [ProfitEditorFinder]::ShowWindow($topHwnd, 9) | Out-Null
}
if ($targetHwnd -ne $topHwnd -and [ProfitEditorFinder]::IsIconic($targetHwnd)) {
  [ProfitEditorFinder]::ShowWindow($targetHwnd, 9) | Out-Null
}
function Restore-CallerWindow {
  [ProfitEditorFinder]::UnpinTopMost($script:topHwnd)
  if ($script:minimizedJarvis -and $script:jarvisHwnd -ne [IntPtr]::Zero) {
    Start-Sleep -Milliseconds 120
    [ProfitEditorFinder]::ShowWindow($script:jarvisHwnd, 9) | Out-Null
    [ProfitEditorFinder]::SetForegroundWindow($script:jarvisHwnd) | Out-Null
    $script:minimizedJarvis = $false
  }
}

$fgOk = $false
try {
  if ($script:jarvisHwnd -ne [IntPtr]::Zero -and -not [ProfitEditorFinder]::IsProfitHwnd($script:jarvisHwnd) -and -not [ProfitEditorFinder]::IsIconic($script:jarvisHwnd)) {
    [ProfitEditorFinder]::PostMessage($script:jarvisHwnd, 0x0112, [IntPtr]0xF020, [IntPtr]::Zero) | Out-Null
    [ProfitEditorFinder]::ShowWindow($script:jarvisHwnd, 6) | Out-Null
    $script:minimizedJarvis = $true
    Start-Sleep -Milliseconds 250
  }

  $fgOk = [ProfitEditorFinder]::ForceForeground($topHwnd)
  if (-not $fgOk -and -not [ProfitEditorFinder]::IsForegroundProfit()) {
    $fgEsc = ([ProfitEditorFinder]::GetForegroundInfo() + " | Editor: " + $desc).Replace('"', '\"')
    Write-Output "{""ok"":false,""error"":""Nao foi possivel trazer o Profit para frente da janela do JARVIS ($fgEsc - verifique se o Profit esta rodando como Administrador).""}"
    Restore-CallerWindow
    exit 0
  }
  Start-Sleep -Milliseconds 120

  $clickRes = [ProfitEditorFinder]::SafeClickEditor($targetHwnd, $topHwnd)
  Start-Sleep -Milliseconds 180

  if (-not $clickRes.StartsWith("OK@")) {
    $cEsc = ($clickRes + " | Editor: " + $desc).Replace('"', '\"')
    Write-Output "{""ok"":false,""error"":""Clique no Editor abortado porque o ponto nao estava sobre o Profit ($cEsc).""}"
    Restore-CallerWindow
    exit 0
  }

  if (-not [ProfitEditorFinder]::IsForegroundProfit()) {
    $fgEsc = ([ProfitEditorFinder]::GetForegroundInfo() + " | Editor: " + $desc).Replace('"', '\"')
    Write-Output "{""ok"":false,""error"":""O foco nao permaneceu no Profit apos clicar no Editor ($fgEsc) — envio cancelado por seguranca para nao digitar no JARVIS.""}"
    Restore-CallerWindow
    exit 0
  }

  # Trava de seguranca: verifica o codigo atual antes de sobrescrever
  [System.Windows.Forms.Clipboard]::Clear()
  Start-Sleep -Milliseconds 50
  if (-not [ProfitEditorFinder]::IsForegroundProfit()) {
    $fgEsc = ([ProfitEditorFinder]::GetForegroundInfo() + " | Editor: " + $desc).Replace('"', '\"')
    Write-Output "{""ok"":false,""error"":""Profit perdeu o foco antes de ler o codigo ($fgEsc) — envio cancelado por seguranca.""}"
    Restore-CallerWindow
    exit 0
  }

  [ProfitEditorFinder]::SendCtrlKey(0x41) # Ctrl+A
  Start-Sleep -Milliseconds 120
  [ProfitEditorFinder]::SendCtrlKey(0x43) # Ctrl+C
  Start-Sleep -Milliseconds 250
  $existing = ""
  try { $existing = [System.Windows.Forms.Clipboard]::GetText() } catch {}

  # Restaura o codigo novo no clipboard
  $clipOk2 = $false
  for ($i = 0; $i -lt 3; $i++) {
    try { [System.Windows.Forms.Clipboard]::SetText($code); $clipOk2 = $true; break } catch { Start-Sleep -Milliseconds 50 }
  }
  if (-not $clipOk2) { Set-Clipboard -Value $code }

  $isSafeTarget = ([string]::IsNullOrWhiteSpace($existing)) -or ($existing.Length -lt 25) -or $existing.Contains("MACRO DOLAR CME") -or $existing.Contains("p1_AM(")
  if (-not $isSafeTarget) {
    $preview = ($existing -replace "[\r\n]+", " ").Trim()
    if ($preview.Length -gt 40) { $preview = $preview.Substring(0, 40) + "..." }
    $previewEsc = $preview.Replace('"', '\"')
    Write-Output "{""ok"":false,""error"":""Aba aberta no Editor nao e Macro_Dolar_CME_Auto ($previewEsc). Por seguranca nao sobrescrevi!""}"
    Restore-CallerWindow
    exit 0
  }

  if (-not [ProfitEditorFinder]::IsForegroundProfit()) {
    $fgEsc = ([ProfitEditorFinder]::GetForegroundInfo() + " | Editor: " + $desc).Replace('"', '\"')
    Write-Output "{""ok"":false,""error"":""Profit perdeu o foco antes de colar o codigo ($fgEsc) — envio cancelado por seguranca.""}"
    Restore-CallerWindow
    exit 0
  }

  [ProfitEditorFinder]::SendCtrlKey(0x41) # Ctrl+A
  Start-Sleep -Milliseconds 120
  [ProfitEditorFinder]::SendCtrlKey(0x56) # Ctrl+V
  Start-Sleep -Milliseconds 300
  [ProfitEditorFinder]::SendCtrlKey(0x24) # Ctrl+Home (tira selecao e vai para linha 1)
  Start-Sleep -Milliseconds 120
  [ProfitEditorFinder]::SendCtrlKey(0x53) # Ctrl+S
  Start-Sleep -Milliseconds 650

  # Minimiza o Editor de Estrategias apos salvar (quando for subjanela MDI)
  if ($targetHwnd -ne $topHwnd) {
    [ProfitEditorFinder]::PostMessage($targetHwnd, 0x0112, [IntPtr]0xF020, [IntPtr]::Zero) | Out-Null
    Start-Sleep -Milliseconds 120
    [ProfitEditorFinder]::ShowWindow($targetHwnd, 6) | Out-Null
  }
  $ow = $origRect.Right - $origRect.Left
  $oh = $origRect.Bottom - $origRect.Top
  if ($wasMax -or ($ow -gt 1200 -and $oh -gt 650)) {
    [ProfitEditorFinder]::ShowWindow($topHwnd, 3) | Out-Null
  } else {
    if ($ow -gt 800 -and $oh -gt 500) {
      [ProfitEditorFinder]::MoveWindow($topHwnd, $origRect.Left, $origRect.Top, $ow, $oh, $true) | Out-Null
    }
  }
} finally {
  Restore-CallerWindow
}

$escapedDesc = $desc.Replace('"', '\"')
Write-Output "{""ok"":true,""message"":""Atualizado e salvo em: $escapedDesc""}"
`;
}

function runPowerShellFile(psFilePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', psFilePath],
      { windowsHide: true }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(stderr.trim() || `PowerShell saiu com código ${code}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

export async function POST(request: Request) {
  if (process.platform !== 'win32') {
    return NextResponse.json(
      { ok: false, error: 'Envio direto disponível apenas no Windows.' },
      { status: 400 }
    );
  }

  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const tmpFile = join(tmpdir(), `jarvis_cme_ntsl_${stamp}.txt`);
  const tmpPsFile = join(tmpdir(), `jarvis_cme_send_${stamp}.ps1`);
  try {
    const body = (await request.json()) as { code?: unknown };
    const code = String(body?.code ?? '').replace(/\r?\n/g, '\r\n');
    if (!code.trim()) {
      return NextResponse.json({ ok: false, error: 'Código NTSL vazio.' }, { status: 400 });
    }

    writeFileSync(tmpFile, code, 'utf8');
    writeFileSync(tmpPsFile, '\uFEFF' + buildPsScript(tmpFile), 'utf8');
    const stdout = await runPowerShellFile(tmpPsFile);
    const lastLine = stdout.trim().split(/\r?\n/).pop() || '{}';
    const parsed = JSON.parse(lastLine) as { ok?: boolean; message?: string; error?: string };

    if (!parsed.ok) {
      return NextResponse.json(
        { ok: false, error: parsed.error || 'Falha ao enviar para o Profit.' },
        { status: 200 }
      );
    }

    return NextResponse.json({ ok: true, message: parsed.message || 'Atualizado no Profit!' });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro ao acionar o Profit.' },
      { status: 500 }
    );
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {
      // ignore
    }
    try {
      unlinkSync(tmpPsFile);
    } catch {
      // ignore
    }
  }
}
