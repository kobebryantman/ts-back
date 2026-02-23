# Visual Interview - Mediasoup 实现文档

## 目录
- [项目概述](#项目概述)
- [架构设计](#架构设计)
- [后端实现](#后端实现)
- [前端实现](#前端实现)
- [工作流程](#工作流程)
- [API接口文档](#api接口文档)
- [WebSocket事件文档](#websocket事件文档)
- [关键配置](#关键配置)
- [常见问题](#常见问题)

---

## 项目概述

Visual Interview 是一个基于 WebRTC 的在线视频面试系统，使用 Mediasoup 作为媒体服务器实现实时音视频通信和屏幕共享功能。

### 技术栈
- **后端**: NestJS + TypeScript + Mediasoup + Socket.IO
- **前端**: Vue 3 + TypeScript + mediasoup-client + Socket.IO Client
- **媒体协议**: WebRTC (SRTP + DTLS + ICE)

### 核心功能
- 实时音视频通话
- 屏幕共享
- 多人房间管理
- 媒体流控制（暂停/恢复/关闭）
- 设备选择和管理

---

## 架构设计

### 系统架构图

```
┌─────────────────────────────────────────────────────────────────┐
│                         浏览器客户端                          │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐      │
│  │  Vue 3 UI   │  │mediasoup-client│  │Socket.IO Client│     │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘      │
│         │                  │                  │               │
└─────────┼──────────────────┼──────────────────┼───────────────┘
          │                  │                  │
          │ HTTP/REST API   │ WebSocket        │ WebRTC Media
          ▼                  ▼                  ▼
┌─────────────────────────────────────────────────────────────────┐
│                      NestJS 后端服务器                        │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐      │
│  │   Controller │◄─►│   Gateway    │◄─►│   Service    │      │
│  │              │  │  (Socket.IO)  │  │  (Mediasoup)  │      │
│  └──────────────┘  └──────────────┘  └──────┬───────┘      │
│                                              │               │
│                                    ┌─────────┴─────────┐    │
│                                    │   Mediasoup Core   │    │
│                                    │  Worker/Router/    │    │
│                                    │  Transport/        │    │
│                                    │  Producer/Consumer │    │
│                                    └───────────────────┘    │
└─────────────────────────────────────────────────────────────────┘
```

### 核心组件

#### 后端组件
1. **MediasoupController** - HTTP API 控制器
   - 处理 REST API 请求
   - 管理媒体流的创建和控制

2. **MediasoupService** - 核心业务逻辑
   - 管理 Mediasoup Worker 和 Router
   - 创建和管理 Transport、Producer、Consumer
   - 房间和参与者管理

3. **MediasoupGateway** - WebSocket 网关
   - 实时事件广播
   - 用户加入/离开通知
   - 媒体流状态同步

#### 前端组件
1. **MediaService** - 媒体服务封装
   - 封装 mediasoup-client API
   - 管理本地媒体流
   - 处理远程媒体流接收

2. **InterviewRoom** - 面试房间主页面
   - 集成视频区域、控制栏、参与者列表
   - 管理房间状态和用户交互

3. **MediasoupSocketClient** - Socket 客户端封装
   - 处理 WebSocket 连接
   - 监听服务器事件

---

## 后端实现

### 1. MediasoupController

**文件位置**: `ts-back/src/mediasoup/controllers/mediasoup.controller.ts`

#### 职责
- 处理 HTTP REST API 请求
- 调用 MediasoupService 执行业务逻辑
- 通过 MediasoupGateway 广播事件

#### 主要接口

##### 获取路由器 RTP 能力
```typescript
GET /api/mediasoup/router-rtp-capabilities
```
- **说明**: 获取服务器支持的媒体编解码器
- **返回**: RtpCapabilities 对象

##### 创建传输通道
```typescript
POST /api/mediasoup/create-transport
Body: {
  transportType: 'webRtc' | 'plain',
  direction: 'send' | 'recv',
  roomId: string,
  peerId: string
}
```
- **说明**: 创建用于发送或接收媒体流的传输通道
- **返回**: TransportResponseDto (包含 iceParameters, iceCandidates, dtlsParameters)

##### 连接传输通道
```typescript
POST /api/mediasoup/connect-transport
Body: {
  transportId: string,
  dtlsParameters: DtlsParameters
}
```
- **说明**: 建立 DTLS 加密连接
- **返回**: 成功/失败状态

##### 创建生产者
```typescript
POST /api/mediasoup/create-producer
Body: {
  transportId: string,
  rtpParameters: RtpParameters,
  kind: 'audio' | 'video' | 'screen',
  roomId: string,
  peerId: string
}
```
- **说明**: 创建媒体流生产者（发送媒体流到服务器）
- **返回**: ProducerResponseDto (包含 producerId, kind)
- **副作用**: 广播 `new-producer` 事件到房间

##### 创建消费者
```typescript
POST /api/mediasoup/create-consumer
Body: {
  transportId: string,
  producerId: string,
  rtpCapabilities: RtpCapabilities,
  roomId: string,
  peerId: string,
  kind?: 'audio' | 'video' | 'screen'
}
```
- **说明**: 创建媒体流消费者（从服务器接收媒体流）
- **返回**: ConsumerResponseDto (包含 consumerId, producerId, rtpParameters)

##### 生产者控制
```typescript
POST /api/mediasoup/pause-producer/:producerId
POST /api/mediasoup/resume-producer/:producerId
POST /api/mediasoup/close-producer/:producerId
```
- **说明**: 暂停/恢复/关闭生产者

##### 消费者控制
```typescript
POST /api/mediasoup/pause-consumer/:consumerId
POST /api/mediasoup/resume-consumer/:consumerId
POST /api/mediasoup/close-consumer/:consumerId
```
- **说明**: 暂停/恢复/关闭消费者

##### 房间管理
```typescript
POST /api/mediasoup/join-room/:roomId/:peerId
POST /api/mediasoup/leave-room/:roomId/:peerId
GET /api/mediasoup/room-info/:roomId
```
- **说明**: 加入/离开房间，获取房间信息

---

### 2. MediasoupService

**文件位置**: `ts-back/src/mediasoup/services/mediasoup.service.ts`

#### 职责
- 管理 Mediasoup Worker 和 Router
- 创建和管理 Transport、Producer、Consumer
- 房间和参与者管理
- 媒体流生命周期管理

#### 核心数据结构

```typescript
// 房间信息
interface RoomInfo {
  roomId: string;
  peers: Set<string>;              // 参与者 peerId 集合
  transports: Set<string>;         // 传输通道 ID 集合
  producers: Map<string, ProducerInfo>;  // 生产者信息映射
  consumers: Set<string>;         // 消费者 ID 集合
}

// 生产者信息
interface ProducerInfo {
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
  peerId: string;
}
```

#### 核心方法

##### 初始化
```typescript
async onModuleInit() {
  await this.initializeWorker();  // 创建 Worker
  await this.createRouter();      // 创建 Router
}
```

##### 创建传输通道
```typescript
async createTransport(
  transportType: 'webRtc' | 'plain',
  direction: 'send' | 'recv',
  roomId: string,
  peerId: string
): Promise<Transport>
```
- 根据 `transportType` 创建 WebRtcTransport 或 PlainTransport
- 配置 ICE 参数（监听 IP、UDP/TCP 支持）
- 将 transport 添加到房间
- 设置 transport 关闭回调

##### 创建生产者
```typescript
async createProducer(
  transportId: string,
  rtpParameters: RtpParameters,
  kind: 'audio' | 'video' | 'screen',
  roomId: string,
  peerId: string
): Promise<Producer>
```
- 对于屏幕共享，将 `kind` 转换为 `video`
- 使用 transport.produce() 创建生产者
- 将生产者添加到房间
- 设置生产者关闭回调

##### 创建消费者
```typescript
async createConsumer(
  transportId: string,
  producerId: string,
  rtpCapabilities: RtpCapabilities,
  roomId: string,
  peerId: string,
  kind: 'audio' | 'video' | 'screen' = 'video'
): Promise<Consumer>
```
- 检查是否可以消费（canConsume）
- 对于视频类型，默认创建为 paused 状态
- 使用 transport.consume() 创建消费者
- 自动恢复消费者（resume）
- 设置消费者关闭回调

##### 房间管理
```typescript
joinRoom(roomId: string, peerId: string): void
leaveRoom(roomId: string, peerId: string): void
getRoomInfo(roomId: string): Promise<RoomInfoDto>
```

---

### 3. MediasoupGateway

**文件位置**: `ts-back/src/mediasoup/gateways/mediasoup.gateway.ts`

#### 职责
- 处理 WebSocket 连接
- 广播实时事件
- 同步房间状态

#### 主要事件处理

##### 用户加入/离开
```typescript
@SubscribeMessage('join-room')
handleJoinRoom(@MessageBody() data: JoinRoomDto)

@SubscribeMessage('leave-room')
handleLeaveRoom(@MessageBody() data: LeaveRoomDto)
```

##### 生产者事件
```typescript
@SubscribeMessage('producer-created')
handleProducerCreated(@MessageBody() data: ProducerCreatedDto)

@SubscribeMessage('producer-closed')
handleProducerClosed(@MessageBody() data: ProducerClosedDto)
```

##### 消费者事件
```typescript
@SubscribeMessage('consumer-created')
handleConsumerCreated(@MessageBody() data: ConsumerCreatedDto)

@SubscribeMessage('consumer-closed')
handleConsumerClosed(@MessageBody() data: ConsumerClosedDto)
```

##### 屏幕共享事件
```typescript
@SubscribeMessage('screen-share-started')
handleScreenShareStarted(@MessageBody() data: ScreenShareStartedDto)

@SubscribeMessage('screen-share-stopped')
handleScreenShareStopped(@MessageBody() data: ScreenShareStoppedDto)
```

#### 广播方法
```typescript
broadcastToRoom(roomId: string, event: string, data: any): Promise<void>
broadcastToAll(event: string, data: any): Promise<void>
```

---

## 前端实现

### 1. MediaService

**文件位置**: `visual-interview-front/src/components/interview/MediaService.ts`

#### 职责
- 封装 mediasoup-client API
- 管理本地媒体流（音频、视频、屏幕共享）
- 管理远程媒体流接收
- 设备选择和管理

#### 核心属性

```typescript
class MediaService {
  private device: Device | null = null;              // Mediasoup 设备
  private sendTransport: Transport | null = null;     // 发送传输
  private recvTransport: Transport | null = null;     // 接收传输
  private audioProducer: Producer | null = null;     // 音频生产者
  private videoProducer: Producer | null = null;     // 视频生产者
  private screenProducer: Producer | null = null;    // 屏幕共享生产者
  private consumers: Map<string, Consumer> = new Map();  // 消费者映射
  private audioStream: MediaStream | null = null;     // 本地音频流
  private videoStream: MediaStream | null = null;     // 本地视频流
  private screenShareStream: MediaStream | null = null;  // 屏幕共享流
  private currentRoomId: string = '';                // 当前房间 ID
  private currentPeerId: string = '';               // 当前 peer ID
}
```

#### 核心方法

##### 初始化设备
```typescript
async initialize() {
  // 1. 获取服务器 RTP 能力
  const routerRtpCapabilities = await mediasoupService.getRouterRtpCapabilities();
  
  // 2. 创建设备
  this.device = new Device();
  
  // 3. 加载 RTP 能力
  await this.device.load({ routerRtpCapabilities });
}
```

##### 创建发送传输
```typescript
async createSendTransport(roomId: string, peerId: string) {
  // 1. 从服务器创建传输
  const transportOptions = await mediasoupService.createTransport(
    'webRtc', 'send', roomId, peerId
  );
  
  // 2. 在客户端创建传输
  this.sendTransport = this.device.createSendTransport({
    id: transportOptions.id,
    iceParameters: transportOptions.iceParameters,
    iceCandidates: transportOptions.iceCandidates,
    dtlsParameters: transportOptions.dtlsParameters
  });
  
  // 3. 处理连接事件
  this.sendTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
    await mediasoupService.connectTransport(transportOptions.id, dtlsParameters);
    callback();
  });
  
  // 4. 处理生产事件
  this.sendTransport.on('produce', async ({ kind, rtpParameters }, callback, errback) => {
    const producerOptions = await mediasoupService.createProducer(
      transportOptions.id, rtpParameters, kind, roomId, peerId
    );
    callback({ producerId: producerOptions.id });
  });
}
```

##### 创建接收传输
```typescript
async createRecvTransport(roomId: string, peerId: string) {
  // 1. 从服务器创建传输
  const transportOptions = await mediasoupService.createTransport(
    'webRtc', 'recv', roomId, peerId
  );
  
  // 2. 在客户端创建传输
  this.recvTransport = this.device.createRecvTransport({
    id: transportOptions.id,
    iceParameters: transportOptions.iceParameters,
    iceCandidates: transportOptions.iceCandidates,
    dtlsParameters: transportOptions.dtlsParameters
  });
  
  // 3. 处理连接事件
  this.recvTransport.on('connect', async ({ dtlsParameters }, callback, errback) => {
    await mediasoupService.connectTransport(transportOptions.id, dtlsParameters);
    callback();
  });
}
```

##### 启动音频
```typescript
async startAudio() {
  // 1. 获取音频流
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: this.selectedAudioDevice ? { exact: this.selectedAudioDevice } : undefined,
      echoCancellation: true,
      noiseSuppression: true
    }
  });
  
  // 2. 获取音频轨道
  const audioTrack = stream.getAudioTracks()[0];
  
  // 3. 创建生产者
  this.audioProducer = await this.sendTransport.produce({
    track: audioTrack,
    kind: 'audio'
  });
  
  // 4. 保存流和状态
  this.audioStream = stream;
  this.audioEnabled = true;
}
```

##### 启动视频
```typescript
async startVideo() {
  let videoTrack: MediaStreamTrack;
  
  try {
    // 尝试获取摄像头流
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        deviceId: this.selectedVideoDevice ? { exact: this.selectedVideoDevice } : undefined,
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 }
      }
    });
    
    videoTrack = stream.getVideoTracks()[0];
    this.videoStream = stream;
  } catch (cameraError) {
    // 摄像头不可用，创建黑屏流
    videoTrack = this.createBlackScreenTrack();
    this.videoStream = new MediaStream([videoTrack]);
  }
  
  // 创建生产者
  this.videoProducer = await this.sendTransport.produce({
    track: videoTrack,
    kind: 'video'
  });
  
  this.videoEnabled = true;
}
```

##### 创建黑屏轨道
```typescript
private createBlackScreenTrack(): MediaStreamTrack {
  // 1. 创建 Canvas
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  
  // 2. 绘制黑屏
  if (ctx) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#666666';
    ctx.font = '20px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('摄像头未启用', canvas.width / 2, canvas.height / 2);
  }
  
  // 3. 从 Canvas 获取流
  const stream = canvas.captureStream(1);
  return stream.getVideoTracks()[0];
}
```

##### 启动屏幕共享
```typescript
async startScreenShare() {
  // 1. 获取屏幕共享流
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      echoCancellation: true,
      noiseSuppression: true
    }
  });
  
  // 2. 保存流
  this.screenShareStream = stream;
  const screenTrack = stream.getVideoTracks()[0];
  
  // 3. 等待 producer ID
  let producerIdResolver: (value: string) => void;
  const producerIdPromise = new Promise<string>((resolve) => {
    producerIdResolver = resolve;
  });
  
  // 4. 设置回调
  const originalCallback = this.onProducerCreatedCallback;
  this.onProducerCreatedCallback = (producerId, kind) => {
    if (kind === 'video' && producerIdResolver) {
      producerIdResolver(producerId);
    }
    if (originalCallback) {
      originalCallback(producerId, kind);
    }
  };
  
  // 5. 创建生产者
  this.screenProducer = await this.sendTransport.produce({
    track: screenTrack,
    kind: 'video'
  });
  
  // 6. 恢复回调并等待 ID
  this.onProducerCreatedCallback = originalCallback;
  const producerId = await producerIdPromise;
  
  // 7. 保存 producer ID
  if (this.screenProducer) {
    this.producerIds.set(this.screenProducer, producerId);
  }
}
```

##### 创建消费者
```typescript
async createConsumer(
  producerId: string,
  kind: 'audio' | 'video' | 'screen',
  roomId: string,
  peerId: string
): Promise<MediaStream | null> {
  // 1. 获取 RTP 能力
  const rtpCapabilities = await mediasoupService.getRouterRtpCapabilities();
  
  // 2. 从后端创建消费者
  const consumerParams = await mediasoupService.createConsumer(
    this.recvTransportId,
    producerId,
    rtpCapabilities,
    roomId,
    peerId,
    kind
  );
  
  // 3. 在客户端创建消费者
  const mediaKind = kind === 'screen' ? 'video' : kind;
  const consumer = await this.recvTransport.consume({
    id: consumerParams.id,
    producerId,
    kind: mediaKind,
    rtpParameters: consumerParams.rtpParameters,
    appData: { kind }
  });
  
  // 4. 保存消费者
  this.consumers.set(consumer.id, consumer);
  
  // 5. 恢复消费者
  await consumer.resume();
  
  // 6. 返回媒体流
  return consumer.track ? new MediaStream([consumer.track]) : null;
}
```

---

### 2. InterviewRoom

**文件位置**: `visual-interview-front/src/views/interview/InterviewRoom.vue`

#### 职责
- 面试房间主页面
- 集成视频区域、控制栏、参与者列表
- 管理房间状态和用户交互

#### 核心流程

##### 页面加载
```typescript
onMounted(async () => {
  addLog("面试房间页面已加载", "info");
  await loadRoomInfo();      // 加载房间信息
  await connectMedia();       // 连接媒体
});
```

##### 连接媒体
```typescript
const connectMedia = async () => {
  // 1. 初始化 mediasoup 设备
  await mediaService.initialize();
  
  // 2. 连接 WebSocket
  socketClient.value = new MediasoupSocketClient("http://localhost:3000");
  await socketClient.value.connect({
    roomId: currentRoom.value.room_id,
    userId: userId,
    peerId: peerId,
    verifyRoom: true,
  });
  
  // 3. 设置 Socket 监听器
  setupSocketListeners(peerId);
  
  // 4. 创建传输
  await mediaService.createSendTransport(roomId, peerId);
  await mediaService.createRecvTransport(roomId, peerId);
  
  // 5. 启动本地媒体流
  await mediaService.startAudio();
  await mediaService.startVideo();
  localStream.value = mediaService.getLocalStream();
};
```

##### Socket 监听器设置
```typescript
const setupSocketListeners = (myPeerId: string) => {
  // 用户加入
  socketClient.value.onUserJoined((data) => {
    addLog(`用户 ${data.peerId} 加入了房间`, "info");
  });
  
  // 用户离开
  socketClient.value.onUserLeft((data) => {
    addLog(`用户 ${data.peerId} 离开了房间`, "info");
  });
  
  // 房间信息（获取已存在的 producers）
  socketClient.value.onRoomInfo(async (data) => {
    for (const producer of data.producers) {
      if (producer.peerId === myPeerId) continue;  // 跳过自己
      
      const remoteStreamData = await mediaService.createConsumer(
        producer.producerId,
        producer.kind,
        roomId,
        myPeerId
      );
      
      // 根据类型更新对应的流状态
      if (producer.kind === 'video') {
        remoteStreams.value.set(producer.producerId, remoteStreamData);
      } else if (producer.kind === 'screen') {
        remoteScreenShareStream.value = remoteStreamData;
      }
    }
  });
  
  // 新的生产者
  socketClient.value.onNewProducer(async (data) => {
    if (data.peerId === myPeerId) return;  // 跳过自己
    
    const remoteStreamData = await mediaService.createConsumer(
      data.producerId,
      data.kind,
      roomId,
      myPeerId
    );
    
    if (data.kind === 'video') {
      remoteStreams.value.set(data.producerId, remoteStreamData);
    } else if (data.kind === 'screen') {
      remoteScreenShareStream.value = remoteStreamData;
    }
  });
  
  // 生产者关闭
  socketClient.value.onProducerClosed((data) => {
    remoteStreams.value.delete(data.producerId);
  });
  
  // 屏幕共享开始
  socketClient.value.onScreenShareStarted(async (data) => {
    currentRoom.value.is_screen_sharing = true;
    currentRoom.value.screen_sharer_id = parseInt(data.peerId) || undefined;
    
    const screenShareStreamData = await mediaService.createConsumer(
      data.producerId,
      'screen',
      roomId,
      myPeerId
    );
    
    remoteScreenShareStream.value = screenShareStreamData;
  });
  
  // 屏幕共享停止
  socketClient.value.onScreenShareStopped((data) => {
    currentRoom.value.is_screen_sharing = false;
    currentRoom.value.screen_sharer_id = undefined;
    remoteScreenShareStream.value = null;
  });
};
```

##### 屏幕共享控制
```typescript
// 开始屏幕共享
const startScreenShare = async (_type: 'screen' | 'window') => {
  const screenProducer = await mediaService.startScreenShare();
  screenShareStream.value = mediaService.getScreenShareStream();
  
  // 更新房间状态
  currentRoom.value.is_screen_sharing = true;
  currentRoom.value.screen_sharer_id = getCurrentUserId();
  
  // 通知后端
  const producerId = mediaService.getScreenProducerId();
  if (producerId) {
    socketClient.value.notifyScreenShareStarted(producerId);
  }
};

// 停止屏幕共享
const stopScreenShare = async () => {
  await mediaService.stopScreenShare();
  screenShareStream.value = null;
  
  // 更新房间状态
  currentRoom.value.is_screen_sharing = false;
  currentRoom.value.screen_sharer_id = undefined;
  
  // 通知后端
  socketClient.value.notifyScreenShareStopped();
};
```

---

## 工作流程

### 1. 用户加入房间流程

```
┌─────────┐                    ┌─────────────┐                    ┌─────────┐
│ 用户 A  │                    │  Mediasoup  │                    │ 用户 B  │
└────┬────┘                    └──────┬──────┘                    └────┬────┘
     │                               │                                 │
     │ 1. 初始化设备                   │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │                                 │
     │ 2. 连接 WebSocket             │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │                                 │
     │ 3. 创建发送 Transport         │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │                                 │
     │ 4. 连接发送 Transport (DTLS)  │                                 │
     ├──────────────────────────────>│                                 │
     │                               │                                 │
     │ 5. 创建接收 Transport         │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │                                 │
     │ 6. 连接接收 Transport (DTLS)  │                                 │
     ├──────────────────────────────>│                                 │
     │                               │                                 │
     │ 7. 启动本地媒体流             │                                 │
     │ (音频 + 视频)                 │                                 │
     │                               │                                 │
     │ 8. 创建 Producer (音频)        │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │ 9. 广播 new-producer            │
     │                               ├────────────────────────────────>│
     │                               │                                 │
     │ 10. 创建 Producer (视频)       │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │ 11. 广播 new-producer           │
     │                               ├────────────────────────────────>│
     │                               │                                 │
     │                               │                                 │ 12. 创建 Consumer (音频)
     │                               │<────────────────────────────────┤
     │                               │────────────────────────────────>│
     │                               │                                 │
     │                               │                                 │ 13. 创建 Consumer (视频)
     │                               │<────────────────────────────────┤
     │                               │────────────────────────────────>│
     │                               │                                 │
     │                               │ 14. WebRTC 媒体流传输              │
     │◄──────────────────────────────┼────────────────────────────────►│
     │                               │                                 │
     │ 15. 显示远程视频               │                                 │ 15. 显示远程视频
     │                               │                                 │
```

### 2. 屏幕共享流程

```
┌─────────┐                    ┌─────────────┐                    ┌─────────┐
│ 用户 A  │                    │  Mediasoup  │                    │ 用户 B  │
└────┬────┘                    └──────┬──────┘                    └────┬────┘
     │                               │                                 │
     │ 1. 用户点击屏幕共享             │                                 │
     │                               │                                 │
     │ 2. 调用 getDisplayMedia        │                                 │
     │ (浏览器弹窗选择屏幕)            │                                 │
     │                               │                                 │
     │ 3. 创建 Producer (screen)      │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │ 4. 广播 screen-share-started    │
     │                               ├────────────────────────────────>│
     │                               │                                 │
     │                               │                                 │ 5. 创建 Consumer (screen)
     │                               │<────────────────────────────────┤
     │                               │────────────────────────────────>│
     │                               │                                 │
     │                               │ 6. WebRTC 屏幕共享流传输         │
     │◄──────────────────────────────┼────────────────────────────────►│
     │                               │                                 │
     │ 7. 显示屏幕共享                │                                 │ 7. 显示屏幕共享
     │                               │                                 │
     │ 8. 用户停止屏幕共享             │                                 │
     │                               │                                 │
     │ 9. 关闭 Producer              │                                 │
     ├──────────────────────────────>│                                 │
     │<──────────────────────────────┤                                 │
     │                               │ 10. 广播 screen-share-stopped   │
     │                               ├────────────────────────────────>│
     │                               │                                 │
     │ 11. 清除屏幕共享显示            │                                 │ 11. 清除屏幕共享显示
     │                               │                                 │
```

### 3. 媒体流控制流程

#### 暂停/恢复视频
```
用户点击暂停视频按钮
  ↓
调用 mediaService.toggleVideo()
  ↓
调用 videoProducer.pause() 或 videoProducer.resume()
  ↓
更新本地视频显示状态
  ↓
调用后端 API 更新媒体状态
```

#### 暂停/恢复音频
```
用户点击静音按钮
  ↓
调用 mediaService.toggleAudio()
  ↓
调用 audioProducer.pause() 或 audioProducer.resume()
  ↓
更新本地音频状态
  ↓
调用后端 API 更新媒体状态
```

---

## API接口文档

### HTTP API 基础信息
- **Base URL**: `http://localhost:3000/api/mediasoup`
- **Content-Type**: `application/json`

### 1. 获取路由器 RTP 能力

**请求**
```http
GET /api/mediasoup/router-rtp-capabilities
```

**响应**
```json
{
  "success": true,
  "data": {
    "codecs": [
      {
        "kind": "audio",
        "mimeType": "audio/opus",
        "clockRate": 48000,
        "channels": 2
      },
      {
        "kind": "video",
        "mimeType": "video/VP8",
        "clockRate": 90000
      }
    ],
    "headerExtensions": [...]
  }
}
```

### 2. 创建传输通道

**请求**
```http
POST /api/mediasoup/create-transport
Content-Type: application/json

{
  "transportType": "webRtc",
  "direction": "send",
  "roomId": "room-123",
  "peerId": "peer-456"
}
```

**响应**
```json
{
  "success": true,
  "data": {
    "id": "transport-789",
    "iceParameters": {
      "usernameFragment": "abc123",
      "password": "xyz789"
    },
    "iceCandidates": [
      {
        "foundation": "1",
        "ip": "127.0.0.1",
        "port": 10000,
        "protocol": "udp",
        "type": "host"
      }
    ],
    "dtlsParameters": {
      "role": "auto",
      "fingerprints": [
        {
          "algorithm": "sha-256",
          "value": "abc123..."
        }
      ]
    }
  }
}
```

### 3. 连接传输通道

**请求**
```http
POST /api/mediasoup/connect-transport
Content-Type: application/json

{
  "transportId": "transport-789",
  "dtlsParameters": {
    "role": "client",
    "fingerprints": [
      {
        "algorithm": "sha-256",
        "value": "abc123..."
      }
    ]
  }
}
```

**响应**
```json
{
  "success": true,
  "message": "Transport connected successfully"
}
```

### 4. 创建生产者

**请求**
```http
POST /api/mediasoup/create-producer
Content-Type: application/json

{
  "transportId": "transport-789",
  "rtpParameters": {
    "codecs": [...],
    "headerExtensions": [...],
    "encodings": [...]
  },
  "kind": "video",
  "roomId": "room-123",
  "peerId": "peer-456"
}
```

**响应**
```json
{
  "success": true,
  "data": {
    "id": "producer-101",
    "kind": "video"
  }
}
```

### 5. 创建消费者

**请求**
```http
POST /api/mediasoup/create-consumer
Content-Type: application/json

{
  "transportId": "transport-790",
  "producerId": "producer-101",
  "rtpCapabilities": {
    "codecs": [...],
    "headerExtensions": [...]
  },
  "roomId": "room-123",
  "peerId": "peer-457",
  "kind": "video"
}
```

**响应**
```json
{
  "success": true,
  "data": {
    "id": "consumer-201",
    "producerId": "producer-101",
    "kind": "video",
    "rtpParameters": {
      "codecs": [...],
      "headerExtensions": [...],
      "encodings": [...]
    }
  }
}
```

### 6. 暂停/恢复生产者

**请求**
```http
POST /api/mediasoup/pause-producer/producer-101
POST /api/mediasoup/resume-producer/producer-101
```

**响应**
```json
{
  "success": true,
  "message": "Producer paused successfully"
}
```

### 7. 暂停/恢复消费者

**请求**
```http
POST /api/mediasoup/pause-consumer/consumer-201
POST /api/mediasoup/resume-consumer/consumer-201
```

**响应**
```json
{
  "success": true,
  "message": "Consumer resumed successfully"
}
```

### 8. 加入房间

**请求**
```http
POST /api/mediasoup/join-room/room-123/peer-456
```

**响应**
```json
{
  "success": true,
  "message": "Peer peer-456 joined room room-123"
}
```

### 9. 获取房间信息

**请求**
```http
GET /api/mediasoup/room-info/room-123
```

**响应**
```json
{
  "success": true,
  "data": {
    "roomId": "room-123",
    "peers": ["peer-456", "peer-457"],
    "transports": ["transport-789", "transport-790"],
    "producers": [
      {
        "producerId": "producer-101",
        "kind": "video",
        "peerId": "peer-456"
      }
    ],
    "consumers": ["consumer-201"]
  }
}
```

---

## WebSocket事件文档

### 连接配置
- **URL**: `ws://localhost:3000`
- **协议**: Socket.IO

### 客户端发送事件

#### 1. join-room
加入房间

**数据**
```typescript
{
  roomId: string;
  peerId: string;
}
```

**示例**
```typescript
socket.emit('join-room', {
  roomId: 'room-123',
  peerId: 'peer-456'
});
```

#### 2. leave-room
离开房间

**数据**
```typescript
{
  roomId: string;
  peerId: string;
}
```

#### 3. producer-created
通知生产者已创建

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
}
```

#### 4. producer-closed
通知生产者已关闭

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  producerId: string;
}
```

#### 5. consumer-created
通知消费者已创建

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  consumerId: string;
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
}
```

#### 6. consumer-closed
通知消费者已关闭

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  consumerId: string;
}
```

#### 7. screen-share-started
通知屏幕共享已开始

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  producerId: string;
}
```

#### 8. screen-share-stopped
通知屏幕共享已停止

**数据**
```typescript
{
  roomId: string;
  peerId: string;
}
```

### 服务器发送事件

#### 1. user-joined
用户加入房间

**数据**
```typescript
{
  roomId: string;
  peerId: string;
}
```

#### 2. user-left
用户离开房间

**数据**
```typescript
{
  roomId: string;
  peerId: string;
}
```

#### 3. new-producer
新的生产者创建

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
}
```

#### 4. producer-closed
生产者关闭

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  producerId: string;
}
```

#### 5. new-consumer
新的消费者创建

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  consumerId: string;
  producerId: string;
  kind: 'audio' | 'video' | 'screen';
}
```

#### 6. consumer-closed
消费者关闭

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  consumerId: string;
  producerId?: string;
}
```

#### 7. screen-share-started
屏幕共享开始

**数据**
```typescript
{
  roomId: string;
  peerId: string;
  producerId: string;
}
```

#### 8. screen-share-stopped
屏幕共享停止

**数据**
```typescript
{
  roomId: string;
  peerId: string;
}
```

#### 9. room-info
房间信息（加入时发送）

**数据**
```typescript
{
  roomId: string;
  peers: string[];
  transports: string[];
  producers: Array<{
    producerId: string;
    kind: 'audio' | 'video' | 'screen';
    peerId: string;
  }>;
  consumers: string[];
}
```

#### 10. server-log
服务器日志

**数据**
```typescript
{
  message: string;
  type: 'info' | 'success' | 'error' | 'warn';
  time: string;
}
```

---

## 关键配置

### 后端配置

#### Mediasoup Worker 配置
```typescript
{
  logLevel: 'warn',        // 日志级别
  rtcMinPort: 10000,      // RTP 最小端口
  rtcMaxPort: 20000       // RTP 最大端口
}
```

#### Router 配置
```typescript
{
  mediaCodecs: [
    { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
    { kind: 'audio', mimeType: 'audio/PCMU', clockRate: 8000, channels: 1 },
    { kind: 'audio', mimeType: 'audio/PCMA', clockRate: 8000, channels: 1 },
    { kind: 'video', mimeType: 'video/VP8', clockRate: 90000 },
    { kind: 'video', mimeType: 'video/VP9', clockRate: 90000 },
    { kind: 'video', mimeType: 'video/H264', clockRate: 90000 }
  ]
}
```

#### Transport 配置
```typescript
// WebRtcTransport
{
  listenIps: [{ ip: '0.0.0.0', announcedIp: '127.0.0.1' }],
  enableUdp: true,
  enableTcp: true,
  preferUdp: true
}

// PlainTransport
{
  listenIp: '0.0.0.0',
  announcedIp: '127.0.0.1',
  enableUdp: true,
  enableTcp: true
}
```

### 前端配置

#### 媒体设备配置
```typescript
// 音频
{
  deviceId: string | undefined,
  echoCancellation: true,
  noiseSuppression: true
}

// 视频
{
  deviceId: string | undefined,
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 30 }
}

// 屏幕共享
{
  video: true,
  audio: {
    echoCancellation: true,
    noiseSuppression: true
  }
}
```

#### Producer 配置
```typescript
{
  track: MediaStreamTrack,
  kind: 'audio' | 'video',
  encodings?: Array<{
    maxBitrate?: number;
    scaleResolutionDownBy?: number;
    maxFramerate?: number;
  }>,
  codecOptions?: {
    videoGoogleStartBitrate?: number;
    videoGoogleMaxBitrate?: number;
  }
}
```

---

## 常见问题

### 1. 视频黑屏问题

**症状**: 远程视频显示黑屏

**可能原因**:
- Consumer 创建时默认为 paused 状态
- RTP 参数不匹配
- 网络连接问题

**解决方案**:
```typescript
// 确保在创建 Consumer 后调用 resume()
await consumer.resume();

// 检查 RTP 能力是否匹配
if (!router.canConsume({ producerId, rtpCapabilities })) {
  throw new Error('Cannot consume');
}
```

### 2. 屏幕共享无法显示

**症状**: 屏幕共享开始但远程看不到

**可能原因**:
- Producer kind 参数错误
- Consumer 未正确创建
- 屏幕共享流轨道已结束

**解决方案**:
```typescript
// 确保使用正确的 kind
const mediaKind = kind === 'screen' ? 'video' : kind;

// 监听轨道结束事件
track.addEventListener('ended', () => {
  console.log('Track ended');
});

// 检查流是否有效
if (!stream || stream.getTracks().length === 0) {
  throw new Error('Invalid stream');
}
```

### 3. 音频无法播放

**症状**: 远程音频无法听到

**可能原因**:
- 浏览器自动播放策略限制
- 音频轨道被静音
- Consumer 未恢复

**解决方案**:
```typescript
// 用户交互后播放音频
videoElement.play();

// 检查音频轨道状态
if (track.muted) {
  console.log('Audio track is muted');
}

// 确保 Consumer 已恢复
await consumer.resume();
```

### 4. 连接超时

**症状**: WebSocket 连接超时

**可能原因**:
- 服务器未启动
- 端口被占用
- 防火墙阻止

**解决方案**:
```typescript
// 检查服务器状态
await fetch('http://localhost:3000/health');

// 使用正确的端口
const socket = io('http://localhost:3000', {
  transports: ['websocket', 'polling'],
  timeout: 10000
});

// 处理连接错误
socket.on('connect_error', (error) => {
  console.error('Connection error:', error);
});
```

### 5. 内存泄漏

**症状**: 长时间使用后内存占用过高

**可能原因**:
- Producer/Consumer 未正确关闭
- 媒体流未释放
- 事件监听器未移除

**解决方案**:
```typescript
// 关闭 Producer
producer.close();
this.producers.delete(producerId);

// 关闭 Consumer
consumer.close();
this.consumers.delete(consumerId);

// 停止媒体流
stream.getTracks().forEach(track => track.stop());

// 移除事件监听器
transport.removeAllListeners();
```

---

## 性能优化建议

### 1. 比特率控制
```typescript
// 根据网络条件调整比特率
const encodings = [
  {
    maxBitrate: 500000,  // 500 Kbps
    scaleResolutionDownBy: 1
  },
  {
    maxBitrate: 250000,  // 250 Kbps
    scaleResolutionDownBy: 2
  }
];

const producer = await transport.produce({
  track,
  encodings
});
```

### 2. 编解码器选择
```typescript
// 优先使用硬件加速编解码器
const codecs = rtpCapabilities.codecs.filter(codec => 
  codec.mimeType === 'video/H264'
);

if (codecs.length > 0) {
  // 使用 H264
}
```

### 3. 暂停不活跃的流
```typescript
// 当用户不看视频时暂停
if (!isVideoVisible) {
  await consumer.pause();
} else {
  await consumer.resume();
}
```

### 4. 使用 Simulcast
```typescript
// 发送多个质量层
const producer = await transport.produce({
  track,
  encodings: [
    { maxBitrate: 1000000, scaleResolutionDownBy: 1 },
    { maxBitrate: 500000, scaleResolutionDownBy: 2 },
    { maxBitrate: 200000, scaleResolutionDownBy: 4 }
  ],
  codecOptions: {
    videoGoogleStartBitrate: 1000
  }
});
```

---

## 总结

Visual Interview 项目使用 Mediasoup 实现了完整的实时音视频通信功能，包括：

1. **媒体流管理**: 通过 Producer/Consumer 模式实现媒体流的发送和接收
2. **屏幕共享**: 支持屏幕和窗口共享，实时传输
3. **房间管理**: 支持多人房间，用户加入/离开管理
4. **媒体控制**: 支持暂停/恢复/关闭媒体流
5. **设备管理**: 支持音频/视频设备选择和切换

通过合理的前后端配合，实现了高效、稳定的实时通信体验。
