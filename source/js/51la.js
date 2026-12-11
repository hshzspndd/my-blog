try {
    //51.1a
    LA.init({ id: "3S6WbM3gyEbs5lab", ck: "3S6WbM3gyEbs5lab", hashMode: true });
    // id 与 ck 来自 51LA V6 站点追踪代码；站点变更时同步更新

    //灵雀应用监控
    new LingQue.Monitor().init({ id: "YOUR_LINGQUE_ID", sendSpaPv: true });
    //这里同样换成你的id
} catch (err) { }
