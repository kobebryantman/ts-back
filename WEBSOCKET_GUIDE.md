# Mediasoup WebSocket 使用指南

## 后端实现

### 1. 安装依赖（已完成）
```bash
npm install @nestjs/platform-socket.io @nestjs/websockets socket.io
```

### 2. Gateway 说明

**文件**: `src/mediasoup/gateways/mediasoup.gateway.ts`

#### WebSocket 事件

| 客户端发送 | 服务器广播 | 说明 |
|------------|------------|------|
| `join-room` | `user-joined` | 用户加入房间 |
| `leave-room` | `user-left` | 用户离开房间 |
| `producer-created` | `new-producer` | 创建新的媒体流生产者 |
| `producer-closed` | `producer-closed` | 关闭媒体流生产者 |
| `consumer-created` | `new-consumer` | 创建新的媒体流消费者 |
| `consumer-closed` | `consumer-closed` | 关闭媒体流消费者 |

### 3. 使用示例

```typescript
import { MediasoupSocketClient } from '@/utils/mediasoupSocket';

const socketClient = new MediasoupSocketClient('http://localhost:3000');

// 连接 WebSocket
await socketClient.connect();

// 加入房间
socketClient.joinRoom('room-123', 'peer-456');

// 监听新用户加入
socketClient.onUserJoined((data) => {
  console.log(`User ${data.peerId} joined room ${data.roomId}`);
  // 调用 HTTP API 创建 Consumer
  createConsumer(data.producerId);
});

// 监听新 Producer
socketClient.onNewProducer((data) => {
  console.log(`New producer ${data.producerId} (${data.kind})`);
  // 调用 HTTP API 创建 Consumer
  createConsumer(data.producerId);
});

// 监听用户离开
socketClient.onUserLeft((data) => {
  console.log(`User ${data.peerId} left room ${data.roomId}`);
  // 关闭对应的 Consumer
  closeConsumer(data.peerId);
});
```

## 前端集成

### 1. 安装依赖
```bash
npm install socket.io-client
```

### 2. 完整工作流程

```typescript
import { MediasoupSocketClient } from '@/utils/mediasoupSocket';
import axios from 'axios';

const API_BASE = 'http://localhost:3000/api/mediasoup';

class MediasoupManager {
  private socketClient: MediasoupSocketClient;
  private roomId: string;
  private peerId: string;
  private device: any;
  private sendTransport: any;
  private recvTransport: any;
  private producers: Map<string, any> = new Map();
  private consumers: Map<string, any> = new Map();

  constructor(roomId: string, peerId: string) {
    this.roomId = roomId;
    this.peerId = peerId;
    this.socketClient = new MediasoupSocketClient('http://localhost:3000');
  }

  async init() {
    // 1. 连接 WebSocket
    await this.socketClient.connect();

    // 2. 设置事件监听
    this.setupEventListeners();

    // 3. 获取服务器 RTP 能力
    const rtpCapabilities = await this.getRouterRtpCapabilities();

    // 4. 加载设备
    this.device = new mediasoup.Device();
    await this.device.load({ routerRtpCapabilities: rtpCapabilities });

    // 5. 创建传输通道
    await this.createTransports();

    // 6. 加入房间
    this.socketClient.joinRoom(this.roomId, this.peerId);

    // 7. 获取本地媒体流
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: true,
    });

    // 8. 创建 Producer
    await this.createProducers(stream);

    // 9. 获取房间信息，创建其他用户的 Consumer
    await this.createConsumersForExistingProducers();
  }

  setupEventListeners() {
    // 监听新用户加入
    this.socketClient.onUserJoined(async (data) => {
      if (data.peerId !== this.peerId) {
        console.log(`User ${data.peerId} joined`);
        // 获取房间信息，创建该用户的 Consumer
        await this.createConsumersForPeer(data.peerId);
      }
    });

    // 监听新 Producer
    this.socketClient.onNewProducer(async (data) => {
      if (data.peerId !== this.peerId) {
        console.log(`New producer ${data.producerId} from ${data.peerId}`);
        // 创建 Consumer
        await this.createConsumer(data.producerId);
      }
    });

    // 监听用户离开
    this.socketClient.onUserLeft((data) => {
      console.log(`User ${data.peerId} left`);
      // 关闭该用户的所有 Consumer
      this.closeConsumersForPeer(data.peerId);
    });

    // 监听 Producer 关闭
    this.socketClient.onProducerClosed((data) => {
      console.log(`Producer ${data.producerId} closed`);
      // 关闭对应的 Consumer
      this.closeConsumer(data.producerId);
    });
  }

  async getRouterRtpCapabilities() {
    const response = await axios.get(`${API_BASE}/router-rtp-capabilities`);
    return response.data.data;
  }

  async createTransports() {
    // 创建发送 Transport
    const sendTransportData = await axios.post(`${API_BASE}/create-transport`, {
      transportType: 'webRtc',
      direction: 'send',
      roomId: this.roomId,
      peerId: this.peerId,
    });

    this.sendTransport = this.device.createSendTransport(sendTransportData.data);
    await this.sendTransport.connect({
      dtlsParameters: sendTransportData.data.dtlsParameters,
    });

    // 创建接收 Transport
    const recvTransportData = await axios.post(`${API_BASE}/create-transport`, {
      transportType: 'webRtc',
      direction: 'recv',
      roomId: this.roomId,
      peerId: this.peerId,
    });

    this.recvTransport = this.device.createRecvTransport(recvTransportData.data);
    await this.recvTransport.connect({
      dtlsParameters: recvTransportData.data.dtlsParameters,
    });
  }

  async createProducers(stream: MediaStream) {
    const audioTrack = stream.getAudioTracks()[0];
    const videoTrack = stream.getVideoTracks()[0];

    // 创建音频 Producer
    const audioProducer = await this.sendTransport.produce({
      track: audioTrack,
      kind: 'audio',
    });

    // 创建视频 Producer
    const videoProducer = await this.sendTransport.produce({
      track: videoTrack,
      kind: 'video',
    });

    this.producers.set(audioProducer.id, audioProducer);
    this.producers.set(videoProducer.id, videoProducer);

    // 通知服务器
    this.socketClient.emit('producer-created', {
      roomId: this.roomId,
      peerId: this.peerId,
      producerId: audioProducer.id,
      kind: 'audio',
    });

    this.socketClient.emit('producer-created', {
      roomId: this.roomId,
      peerId: this.peerId,
      producerId: videoProducer.id,
      kind: 'video',
    });
  }

  async createConsumer(producerId: string) {
    const consumerData = await axios.post(`${API_BASE}/create-consumer`, {
      transportId: this.recvTransport.id,
      producerId: producerId,
      rtpCapabilities: this.device.rtpCapabilities,
      roomId: this.roomId,
      peerId: this.peerId,
    });

    const consumer = await this.recvTransport.consume({
      ...consumerData.data,
    });

    this.consumers.set(consumer.id, consumer);

    // 通知服务器
    this.socketClient.emit('consumer-created', {
      roomId: this.roomId,
      peerId: this.peerId,
      consumerId: consumer.id,
      producerId: producerId,
      kind: consumer.kind,
    });

    return consumer;
  }

  async createConsumersForExistingProducers() {
    const roomInfo = await axios.get(`${API_BASE}/room-info/${this.roomId}`);

    for (const producerId of roomInfo.data.data.producers) {
      // 检查是否是自己的 Producer
      if (!this.producers.has(producerId)) {
        await this.createConsumer(producerId);
      }
    }
  }

  closeConsumer(consumerId: string) {
    const consumer = this.consumers.get(consumerId);
    if (consumer) {
      consumer.close();
      this.consumers.delete(consumerId);
    }
  }

  closeConsumersForPeer(peerId: string) {
    for (const [consumerId, consumer] of this.consumers) {
      if (consumer.appData.peerId === peerId) {
        this.closeConsumer(consumerId);
      }
    }
  }

  async cleanup() {
    // 关闭所有 Producer
    for (const producer of this.producers.values()) {
      await axios.post(`${API_BASE}/close-producer/${producer.id}`);
      producer.close();
    }

    // 关闭所有 Consumer
    for (const consumer of this.consumers.values()) {
      await axios.post(`${API_BASE}/close-consumer/${consumer.id}`);
      consumer.close();
    }

    // 离开房间
    this.socketClient.leaveRoom(this.roomId, this.peerId);

    // 断开 WebSocket
    this.socketClient.disconnect();
  }
}

// 使用示例
async function main() {
  const manager = new MediasoupManager('room-123', 'peer-456');
  await manager.init();

  // ... 等待用户操作
}

// 清理
window.addEventListener('beforeunload', () => {
  manager.cleanup();
});
```

## 优势

### 使用 WebSocket vs HTTP 轮询

| 特性 | WebSocket | HTTP 轮询 |
|------|-----------|------------|
| 实时性 | ✅ 毫秒级 | ❌ 秒级 |
| 服务器负载 | ✅ 低 | ❌ 高 |
| 带宽消耗 | ✅ 低 | ❌ 高 |
| 用户体验 | ✅ 流畅 | ❌ 卡顿 |
| 实现复杂度 | ⚠️ 中等 | ✅ 简单 |

### 适用场景

**推荐使用 WebSocket**：
- 多人视频会议（3人以上）
- 实时协作应用
- 在线教育
- 游戏直播

**可以使用 HTTP 轮询**：
- 1对1面试
- 低频更新场景
- 简单原型验证

## 注意事项

1. **WebSocket 端口**: 默认 3000，与 HTTP 服务相同
2. **CORS 配置**: Gateway 已配置允许所有来源
3. **重连机制**: 客户端支持自动重连（最多5次）
4. **房间管理**: 离开房间时自动清理资源
5. **错误处理**: 所有 API 调用都包含 try-catch
