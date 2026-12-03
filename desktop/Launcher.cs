using System;
using System.Diagnostics;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Web.Script.Serialization;

class Launcher : Form {
    Process server;
    TextBox output = new TextBox();
    StreamWriter log;
    string profile;
    Label mode = new Label();
    Label hardware = new Label();
    Label configuration = new Label();
    Button browser = new Button();
    string localUrl;
    public Launcher() {
        string name=Path.GetFileName(Application.ExecutablePath);
        profile=name.Contains("High") ? "high" : name.Contains("Standard") ? "standard" : "auto";
        Text="作文 OCR · 自動硬體配置";
        Width=880;Height=620;MinimumSize=new Size(720,500);
        output.Multiline=true;output.ReadOnly=true;output.ScrollBars=ScrollBars.Vertical;output.Dock=DockStyle.Fill;output.Font=new Font("Microsoft JhengHei",10);
        Controls.Add(output);
        Panel summary=new Panel();summary.Dock=DockStyle.Top;summary.Height=178;summary.BackColor=Color.FromArgb(241,247,244);Controls.Add(summary);
        mode.Text="正在偵測電腦配備…";mode.Font=new Font("Microsoft JhengHei",15,FontStyle.Bold);mode.SetBounds(16,12,800,30);summary.Controls.Add(mode);
        hardware.Text="CPU、實體核心與記憶體資訊準備中";hardware.Font=new Font("Microsoft JhengHei",10);hardware.SetBounds(16,50,800,48);hardware.Anchor=AnchorStyles.Top|AnchorStyles.Left|AnchorStyles.Right;summary.Controls.Add(hardware);
        configuration.Text="首次啟動會測速，後續重用已驗證配置。";configuration.SetBounds(16,106,610,54);configuration.Font=new Font("Microsoft JhengHei",10);summary.Controls.Add(configuration);
        browser.Text="開啟作文 OCR";browser.Enabled=false;browser.SetBounds(650,115,160,36);browser.Anchor=AnchorStyles.Top|AnchorStyles.Right;browser.Click+=delegate { if(localUrl!=null)Process.Start(new ProcessStartInfo(localUrl){UseShellExecute=true}); };summary.Controls.Add(browser);
        Shown += delegate { StartServer(); };
        FormClosing += delegate {
            if(server!=null && !server.HasExited) {
                var stop=new ProcessStartInfo("taskkill.exe","/PID "+server.Id+" /T /F");stop.UseShellExecute=false;stop.CreateNoWindow=true;
                using(var child=Process.Start(stop)) child.WaitForExit(5000);
            }
            if(log!=null)log.Dispose();
        };
    }
    void Append(string line) {
        if(line==null || IsDisposed)return;
        if(InvokeRequired){BeginInvoke(new Action<string>(Append),line);return;}
        if(line.StartsWith("DESKTOP_STATUS:")){
            try{UpdateStatus(new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(line.Substring(15)));}catch(Exception){output.AppendText("硬體狀態顯示更新失敗；詳細資訊見下方記錄。"+Environment.NewLine);}
        }
        output.AppendText(line+Environment.NewLine);
        if(output.TextLength>120000)output.Text=output.Text.Substring(output.TextLength-80000);
        if(log!=null){log.WriteLine(line);log.Flush();}
    }
    void UpdateStatus(Dictionary<string,object> state) {
        string stage=(string)state["stage"];
        var h=(Dictionary<string,object>)state["hardware"];
        bool high=(string)state["effective_profile"]=="high";
        mode.Text=(high?"高階模式":"標準模式")+" · 自動選擇";
        hardware.Text=String.Format("{0} · {1} 實體核心 / {2} 執行緒\n記憶體 {3} GiB · 啟動時可用 {4} GiB",h["cpu"],h["physical_cores"],h["logical_threads"],h["ram_gb"],h["available_gb"]);
        Text="作文 OCR · "+(high?"高階模式":"標準模式");
        if(stage=="detected")configuration.Text=high?"硬體與可用記憶體符合高階條件，正在選擇測速配置。":"採標準配置；高階需至少 20 執行緒、32 GB 級 RAM、20 GiB 可用 RAM。";
        if(stage=="tuning")configuration.Text=String.Format("正在測速 {0}/{1}；只採用文字結果一致的配置。",state["current"],state["total"]);
        if(state.ContainsKey("selected")){
            var c=(Dictionary<string,object>)state["selected"];
            configuration.Text=String.Format("實際配置：每程序 {0} 執行緒 × {1} OCR 程序 · 批次 {2} · 同時 {3} 篇\n關閉此視窗會停止本地服務；請先下載核對 JSON。",c["threads"],c["workers"],c["batch"],high?10:1);
        }
        if(stage=="serving"){localUrl=(string)state["url"];browser.Enabled=true;}
    }
    void StartServer() {
        try {
            string root=Path.GetDirectoryName(Application.ExecutablePath);
            string data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CompositionOCR");Directory.CreateDirectory(data);
            log=new StreamWriter(Path.Combine(data,"launcher-"+profile+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+".log"),false,System.Text.Encoding.UTF8);
            string python=Path.Combine(root,"runtime","python.exe");
            if(!File.Exists(python))throw new Exception("缺少 runtime。請完整解壓縮資料夾，不要只複製 EXE。");
            var start=new ProcessStartInfo(python,"-u -m desktop.run"+(profile=="auto"?"":" --profile "+profile)+(Environment.GetEnvironmentVariable("DESKTOP_NO_BROWSER")=="1"?" --no-browser":""));
            start.WorkingDirectory=root;start.UseShellExecute=false;start.CreateNoWindow=true;start.RedirectStandardOutput=true;start.RedirectStandardError=true;
            start.StandardOutputEncoding=System.Text.Encoding.UTF8;start.StandardErrorEncoding=System.Text.Encoding.UTF8;
            start.EnvironmentVariables["PYTHONIOENCODING"]="utf-8";
            server=new Process();server.StartInfo=start;
            server.OutputDataReceived+=(s,e)=>Append(e.Data);server.ErrorDataReceived+=(s,e)=>Append(e.Data);
            server.Start();server.BeginOutputReadLine();server.BeginErrorReadLine();
            Append("已開始本地硬體偵測與 OCR 測速。模型隨附，無需安裝 Python；AI API 需另行設定。");
        } catch(Exception e){Append(e.Message);MessageBox.Show(e.Message,"作文 OCR 啟動失敗");}
    }
    [STAThread] static void Main(){Application.EnableVisualStyles();Application.Run(new Launcher());}
}
