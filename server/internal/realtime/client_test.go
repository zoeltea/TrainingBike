package realtime

import (
	"sync"
	"testing"

	"github.com/coder/websocket"
)

func TestClientEnqueueConcurrentWithCloseNeverPanics(t *testing.T) {
	for round := 0; round < 50; round++ {
		c := newClient("u1", "Rider", "peloton:pacer-25", nil, nil)
		var wg sync.WaitGroup
		for i := 0; i < 32; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for j := 0; j < 200; j++ {
					c.Enqueue([]byte(`{"t":"batch"}`))
				}
			}()
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			c.Close(websocket.StatusNormalClosure, "bye")
		}()
		wg.Wait()
	}
}
